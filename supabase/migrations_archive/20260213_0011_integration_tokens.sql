-- Create a table to store integration tokens (e.g. Gmail)
-- This table should be secured and only accessible by service role or specific admin functions

CREATE TABLE IF NOT EXISTS public.integration_tokens (
    service text PRIMARY KEY,
    access_token text,
    refresh_token text,
    expires_at bigint,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable RLS
ALTER TABLE public.integration_tokens ENABLE ROW LEVEL SECURITY;

-- Create policy to allow only service role to access tokens (for Edge Functions)
-- We might also allow admins to read *status* but not tokens directly if we separate columns, 
-- but for now, strict service-only access is safest.
CREATE POLICY "Service role can manage integration tokens"
    ON public.integration_tokens
    USING ( auth.role() = 'service_role' )
    WITH CHECK ( auth.role() = 'service_role' );

-- Grant access to service_role
GRANT ALL ON public.integration_tokens TO service_role;
