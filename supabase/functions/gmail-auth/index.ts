
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.47.0";

const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
    if (req.method === "OPTIONS") {
        return new Response("ok", { headers: corsHeaders });
    }

    try {
        const supabaseClient = createClient(
            Deno.env.get("SUPABASE_URL") ?? "",
            Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
        );

        let body = {};
        try {
            const text = await req.text();
            if (text) body = JSON.parse(text);
        } catch (e) {
            console.error("Error parsing body:", e);
        }

        // Default empty body if parsing fails
        const { action, code, redirect_uri, pageToken, q, threadId, messageId, attachmentId } = body as any;

        console.log(`Received action: ${action}`);

        if (action === "checkStatus") {
            console.log("Checking integration status...");
            const { data, error } = await supabaseClient
                .from("integration_tokens")
                .select("updated_at, service")
                .eq("service", "gmail")
                .maybeSingle(); // Use maybeSingle to avoid error if no row found.

            if (error) {
                console.error("Database error:", error);
                throw error;
            }

            return new Response(JSON.stringify({ connected: !!data, last_updated: data?.updated_at }), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        if (action === "auth_url") {
            const clientId = Deno.env.get("GMAIL_CLIENT_ID");
            if (!clientId) throw new Error("Missing GMAIL_CLIENT_ID env var");

            const scopes = [
                "https://www.googleapis.com/auth/gmail.readonly",
                "https://www.googleapis.com/auth/userinfo.email"
            ].join(" ");

            const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${redirect_uri}&response_type=code&scope=${scopes}&access_type=offline&prompt=consent`;

            return new Response(JSON.stringify({ url }), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        if (action === "exchange") {
            if (!code || !redirect_uri) throw new Error("Missing code or redirect_uri");

            const clientId = Deno.env.get("GMAIL_CLIENT_ID");
            const clientSecret = Deno.env.get("GMAIL_CLIENT_SECRET");
            if (!clientId || !clientSecret) throw new Error("Missing OAuth secrets");

            const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    code,
                    client_id: clientId,
                    client_secret: clientSecret,
                    redirect_uri,
                    grant_type: "authorization_code",
                }),
            });

            const tokens = await tokenResponse.json();
            if (tokens.error) throw new Error(`Google Error: ${tokens.error_description || tokens.error}`);

            // Save to DB
            const { error } = await supabaseClient
                .from("integration_tokens")
                .upsert({
                    service: "gmail",
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token,
                    expires_at: Date.now() + (tokens.expires_in * 1000),
                    updated_at: new Date().toISOString(),
                });

            if (error) throw error;

            return new Response(JSON.stringify({ success: true }), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        // Helper to get valid token
        async function getAccessToken() {
            const { data, error } = await supabaseClient
                .from("integration_tokens")
                .select("*")
                .eq("service", "gmail")
                .maybeSingle();

            if (error || !data) throw new Error("No Gmail integration found");

            if (data.expires_at > Date.now() + 60000) {
                return data.access_token;
            }

            // Refresh
            if (!data.refresh_token) throw new Error("No refresh token available");

            const clientId = Deno.env.get("GMAIL_CLIENT_ID");
            const clientSecret = Deno.env.get("GMAIL_CLIENT_SECRET");
            if (!clientId || !clientSecret) throw new Error("Missing OAuth secrets for refresh");

            const refreshResponse = await fetch("https://oauth2.googleapis.com/token", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams({
                    client_id: clientId,
                    client_secret: clientSecret,
                    refresh_token: data.refresh_token,
                    grant_type: "refresh_token",
                }),
            });

            const newTokens = await refreshResponse.json();
            if (newTokens.error) throw new Error("Failed to refresh token: " + (newTokens.error_description || newTokens.error));

            await supabaseClient
                .from("integration_tokens")
                .update({
                    access_token: newTokens.access_token,
                    expires_at: Date.now() + (newTokens.expires_in * 1000),
                    updated_at: new Date().toISOString(),
                })
                .eq("service", "gmail");

            return newTokens.access_token;
        }

        if (action === "listThreads") {
            const token = await getAccessToken();
            const params = new URLSearchParams({ maxResults: "20" });
            if (pageToken) params.append("pageToken", pageToken);
            if (q) params.append("q", q);

            console.log(`Fetching threads with params: ${params.toString()}`);

            const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` },
            });

            const data = await response.json();

            if (!response.ok) {
                console.error("Google API Error (listThreads):", data);
                throw new Error(`Gmail API Error: ${data.error?.message || JSON.stringify(data)}`);
            }

            return new Response(JSON.stringify(data), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        if (action === "getThread") {
            const token = await getAccessToken();
            const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${threadId}?format=full`, {
                headers: { Authorization: `Bearer ${token}` },
            });
            const data = await response.json();
            return new Response(JSON.stringify(data), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        if (action === "getAttachment") {
            const token = await getAccessToken();
            const response = await fetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/attachments/${attachmentId}`,
                { headers: { Authorization: `Bearer ${token}` } }
            );
            const data = await response.json();
            return new Response(JSON.stringify(data), {
                headers: { ...corsHeaders, "Content-Type": "application/json" },
            });
        }

        throw new Error("Unknown action: " + action);

    } catch (error) {
        console.error(" Function Error:", error);
        return new Response(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
    }
});
