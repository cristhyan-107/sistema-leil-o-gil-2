import { IncomingMessage, ServerResponse } from 'http';
import { supabase } from '../lib/supabase';
import { SplitwiseClient } from '../lib/splitwise';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
    // CORS Helper
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.statusCode = 200;
        res.end();
        return;
    }

    try {
        const url = new URL(req.url || '', `http://${req.headers.host || 'localhost'}`);
        const action = url.searchParams.get('action');
        const splitwise = new SplitwiseClient();

        // ----------------------------------------------------------------------
        // ACTION: AUTH (Start OAuth Flow)
        // ----------------------------------------------------------------------
        if (action === 'auth') {
            const property = url.searchParams.get('property');
            if (!property) {
                throw new Error('Property name is required for auth');
            }

            const { token, secret } = await splitwise.getOAuthRequestToken();

            const { error } = await supabase
                .from('oauth_requests')
                .insert({ request_token: token, request_secret: secret, property_name: property });

            if (error) throw error;

            res.statusCode = 302;
            res.setHeader('Location', `https://secure.splitwise.com/authorize?oauth_token=${token}`);
            res.end();
            return;
        }

        // ----------------------------------------------------------------------
        // ACTION: CALLBACK (Finish OAuth Flow)
        // ----------------------------------------------------------------------
        if (action === 'callback') {
            const oauth_token = url.searchParams.get('oauth_token');
            const oauth_verifier = url.searchParams.get('oauth_verifier');

            if (!oauth_token || !oauth_verifier) {
                throw new Error('Missing oauth_token or oauth_verifier');
            }

            // Retrieve secret from DB
            const { data: requestData, error: requestError } = await supabase
                .from('oauth_requests')
                .select('request_secret, property_name')
                .eq('request_token', oauth_token)
                .single();

            if (requestError || !requestData) throw new Error('Invalid or expired request token');

            const { accessToken, accessSecret } = await splitwise.getOAuthAccessToken(
                oauth_token,
                requestData.request_secret,
                oauth_verifier
            );

            // Save connection
            const { data: user } = await splitwise.getCurrentUser(accessToken, accessSecret);
            const splitwiseUserId = user.user.id;

            // Upsert connection
            await supabase.from('splitwise_connections').upsert({
                splitwise_user_id: splitwiseUserId,
                access_token: accessToken,
                access_secret: accessSecret,
                updated_at: new Date().toISOString()
            }, { onConflict: 'splitwise_user_id' });

            // Link Property to Splitwise Group (Auto-match)
            // fetch groups
            const groups = await splitwise.getGroups(accessToken, accessSecret);
            const propertyNameLower = requestData.property_name.toLowerCase();

            // Try to find a group that matches the property name
            const matchedGroup = groups.find(g => g.name.toLowerCase().includes(propertyNameLower));

            if (matchedGroup) {
                await supabase.from('property_splitwise_links').upsert({
                    property_name: requestData.property_name,
                    splitwise_group_id: matchedGroup.id,
                    splitwise_user_id: splitwiseUserId
                });
            }

            // Redirect to frontend
            res.statusCode = 302;
            res.setHeader('Location', `${process.env.APP_URL}/fluxo?status=connected&property=${encodeURIComponent(requestData.property_name)}`);
            res.end();
            return;
        }

        // ----------------------------------------------------------------------
        // ACTION: SYNC (Fetch Expenses)
        // ----------------------------------------------------------------------
        if (action === 'sync') {
            const property = url.searchParams.get('property');
            if (!property) throw new Error('Property name required');

            // Get link
            const { data: link, error: linkError } = await supabase
                .from('property_splitwise_links')
                .select('splitwise_group_id, splitwise_user_id')
                .eq('property_name', property)
                .single();

            if (linkError || !link) throw new Error('Property not linked to Splitwise');

            // Get tokens
            const { data: conn, error: connError } = await supabase
                .from('splitwise_connections')
                .select('access_token, access_secret')
                .eq('splitwise_user_id', link.splitwise_user_id)
                .single();

            if (connError || !conn) throw new Error('No Splitwise connection found for this user');

            const expenses = await splitwise.getExpenses(conn.access_token, conn.access_secret, link.splitwise_group_id);

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, expenses }));
            return;
        }

        // Fallback
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'Invalid action' }));

    } catch (error: any) {
        console.error('API Error:', error);
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({
            error: error.message || 'Internal Server Error',
            stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
        }));
    }
}
