import { OAuth } from 'oauth';

export interface SplitwiseTokens {
    token: string;
    secret: string;
}

export interface SplitwiseGroup {
    id: number;
    name: string;
    updated_at: string;
    members: any[];
}

export interface SplitwiseExpense {
    id: number;
    description: string;
    cost: string;
    date: string;
    currency_code: string;
}

export class SplitwiseClient {
    private oauth: OAuth;

    constructor() {
        const consumerKey = process.env.SPLITWISE_CONSUMER_KEY;
        const consumerSecret = process.env.SPLITWISE_CONSUMER_SECRET;
        const appUrl = process.env.APP_URL;

        if (!consumerKey || !consumerSecret || !appUrl) {
            throw new Error('Missing Splitwise environment variables');
        }

        this.oauth = new OAuth(
            'https://secure.splitwise.com/api/v3.0/get_request_token',
            'https://secure.splitwise.com/api/v3.0/get_access_token',
            consumerKey,
            consumerSecret,
            '1.0A',
            `${appUrl}/api/splitwise?action=callback`,
            'HMAC-SHA1'
        );
    }

    getOAuthRequestToken(): Promise<{ token: string; secret: string; results: any }> {
        return new Promise((resolve, reject) => {
            this.oauth.getOAuthRequestToken((err, token, secret, results) => {
                if (err) return reject(err);
                resolve({ token, secret, results });
            });
        });
    }

    getOAuthAccessToken(token: string, secret: string, verifier: string): Promise<{ accessToken: string; accessSecret: string; results: any }> {
        return new Promise((resolve, reject) => {
            this.oauth.getOAuthAccessToken(token, secret, verifier, (err, accessToken, accessSecret, results) => {
                if (err) return reject(err);
                resolve({ accessToken, accessSecret, results });
            });
        });
    }

    private getRequest(url: string, token: string, secret: string): Promise<any> {
        return new Promise((resolve, reject) => {
            this.oauth.get(url, token, secret, (err, data) => {
                if (err) return reject(err);
                try {
                    const parsed = JSON.parse(data as string);
                    resolve(parsed);
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    async getCurrentUser(token: string, secret: string) {
        return this.getRequest('https://secure.splitwise.com/api/v3.0/get_current_user', token, secret);
    }

    async getGroups(token: string, secret: string): Promise<SplitwiseGroup[]> {
        const response = await this.getRequest('https://secure.splitwise.com/api/v3.0/get_groups', token, secret);
        return response.groups || [];
    }

    async getExpenses(token: string, secret: string, groupId?: number): Promise<SplitwiseExpense[]> {
        let url = 'https://secure.splitwise.com/api/v3.0/get_expenses?limit=100';
        if (groupId) {
            url += `&group_id=${groupId}`;
        }
        const response = await this.getRequest(url, token, secret);
        return response.expenses || [];
    }
}
