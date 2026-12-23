CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT,
  target_position TEXT NOT NULL,
  preferred_language TEXT NOT NULL DEFAULT 'fr' CHECK (preferred_language IN ('fr','en','ar')),
  cv_storage_key TEXT,
  consent_recording_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','in_progress','completed','cancelled')),
  interview_type TEXT NOT NULL DEFAULT 'face_to_face' CHECK (interview_type IN ('face_to_face','remote')),
  language TEXT NOT NULL DEFAULT 'fr' CHECK (language IN ('fr','en','ar')),
  max_questions INTEGER NOT NULL DEFAULT 40 CHECK (max_questions BETWEEN 1 AND 40),
  overall_score NUMERIC(5,2),
  validation_percent NUMERIC(5,2),
  recruiter_notes TEXT,
  scheduled_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interview_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id UUID NOT NULL REFERENCES interviews(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  expected_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_score NUMERIC(4,2) NOT NULL DEFAULT 20,
  UNIQUE(interview_id, position)
);

CREATE TABLE IF NOT EXISTS interview_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES interview_questions(id) ON DELETE CASCADE,
  transcript TEXT,
  audio_storage_key TEXT,
  score NUMERIC(4,2) CHECK (score >= 0 AND score <= 20),
  feedback TEXT,
  reviewer_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_created_at ON candidates(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_interviews_candidate ON interviews(candidate_id);
CREATE INDEX IF NOT EXISTS idx_interviews_status ON interviews(status);

-- Store the fact that consent was confirmed for this interview session.
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS consent_recorded_at TIMESTAMPTZ;
ALTER TABLE interviews ADD COLUMN IF NOT EXISTS room_code TEXT;
