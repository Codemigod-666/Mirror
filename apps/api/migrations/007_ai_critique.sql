-- "Critique my design": an AI job whose result is comments, not shapes. Only adds, so the version before still runs.
alter table ai_jobs drop constraint ai_jobs_kind_check;
alter table ai_jobs add constraint ai_jobs_kind_check check (kind in ('cluster','diagram','summary','critique'));
-- set on comments the AI wrote. author_id is then the person who asked for them.
alter table comments add column ai_job_id uuid references ai_jobs(id) on delete set null;
alter table comments add column by_ai boolean not null default false;
create index comments_ai_job_idx on comments (ai_job_id) where ai_job_id is not null;
