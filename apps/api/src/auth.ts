import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import bcrypt from "bcryptjs"
import jwt from "jsonwebtoken" 
import {z} from "zod"
import { config } from "./config.js" 
import { query } from "./db.js"

declare module 'fastify' {
    interface FastifyRequest { user: {id: string}}
}

const registerBody = z.object({
    email: z.email().toLowerCase(),
    name: z.string().trim().min(1).max(100),
    password: z.string().min(8).max(72),
}); 

const loginBody = z.object({
    email: z.email().toLowerCase(),
    password: z.string().min(1).max(72)
})

export async function auth(request: FastifyRequest, reply: FastifyReply) {
    const [schema, token] = (request.headers.authorization ?? '').split(' ');
    if (schema !== 'Bearer' || !token) return reply.code(401).send({
        error: 'Unauthorized'
    });

    try {
        const payload = jwt.verify(token, config.jwtSecret, {algorithms: ['HS256']});
        if (typeof payload === 'string' || !payload.sub) throw new Error('bad payload'); 
        request.user = {id: payload.sub}
    } catch {
        return reply.code(401).send({error: 'Unauthorized'});
    }
}

export const signToken = (userId: string): string => {
    return jwt.sign({sub: userId}, config.jwtSecret, {expiresIn: '7d'});
} 

export async function authRoutes(app: FastifyInstance) {

    // register route
    app.post('/api/auth/register', async(request, reply) => {
        const body = registerBody.safeParse(request.body);

        if (!body.success) return reply.code(400).send({
            error: "invalid input"
        }); 

        const {email, name, password } = body.data;
        const hash = await bcrypt.hash(password, 10); 

        try {
            const {rows} = await query (
                'insert into users (email, name, password_hash) values ($1, $2, $3) returning id, email, name', [email, name, hash],
            ); 

            return reply.code(201).send({
                token: signToken(rows[0].id),
                user: rows[0]
            });
        } catch (e: any) {
            if (e.code == '23505') return reply.code(409).send({
                error: 'Email already registered'
            }); 
            throw e;
        }
    }); 

    // login route 

    app.post('/api/auth/login', async(request, reply) => {
        const body = loginBody.safeParse(request.body); 

        if (!body.success) return reply.code(400).send({
            error: 'Invalid input'
        });

        const {email, password} = body.data; 
        const {rows} = await query(
            'select id, email, name, password_hash from users where email = $1',
            [email]
        );

        const user = rows[0] 
        const ok = user && (await bcrypt.compare(password, user.password_hash));
        if (!ok) return reply.code(401).send({
            error: 'Invalid email or password'
        });

        return {
            token: signToken(user.id),
            user: {id: user.id, email: user.email, name: user.name},
        };
    });

    app.get('/api/me', {preHandler: auth}, async( request, reply) => {
        const {rows} = await query('select id, email, name from users where id=$1', [request.user.id]); 

        if (!rows[0]) return reply.code(401).send({
            error: "Unauthorized"
        }); 
        return {user: rows[0]};
    });
}