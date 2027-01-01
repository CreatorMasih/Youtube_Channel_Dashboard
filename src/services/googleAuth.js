const fs = require('fs');
const { google } = require('googleapis');
const config = require('../config');
const logger = require('../utils/logger');

class GoogleAuthService {
  constructor() {
    this.oauth2Client = null;
    this._initClient();
  }

  _initClient() {
    if (!config.google.clientId || !config.google.clientSecret) {
      logger.warn(
        'Auth',
        'GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in .env. Configure them before connecting Google.'
      );
      return;
    }

    this.oauth2Client = new google.auth.OAuth2(
      config.google.clientId,
      config.google.clientSecret,
      config.google.redirectUri
    );

    // Persist refreshed tokens automatically
    this.oauth2Client.on('tokens', (tokens) => {
      try {
        const existing = this._readStoredTokens() || {};
        const merged = { ...existing, ...tokens };
        this._saveTokens(merged);
        logger.info('Auth', 'OAuth tokens refreshed and saved.');
      } catch (err) {
        logger.error('Auth', `Failed to save refreshed tokens: ${err.message}`);
      }
    });

    const stored = this._readStoredTokens();
    if (stored && (stored.refresh_token || stored.access_token)) {
      this.oauth2Client.setCredentials(stored);
      logger.info('Auth', 'Loaded saved Google OAuth credentials from data/tokens.json.');
    } else if (config.google.refreshToken) {
      this.oauth2Client.setCredentials({ refresh_token: config.google.refreshToken });
      logger.info('Auth', 'Loaded Google OAuth refresh token from GOOGLE_REFRESH_TOKEN env.');
    }
  }

  _readStoredTokens() {
    if (!fs.existsSync(config.tokenPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(config.tokenPath, 'utf8'));
    } catch (err) {
      logger.error('Auth', `Could not parse tokens.json: ${err.message}`);
      return null;
    }
  }

  _saveTokens(tokens) {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(config.tokenPath, JSON.stringify(tokens, null, 2), 'utf8');
  }

  isConfigured() {
    return Boolean(config.google.clientId && config.google.clientSecret);
  }

  isAuthenticated() {
    if (!this.oauth2Client) return false;
    const creds = this.oauth2Client.credentials;
    return Boolean(creds && (creds.refresh_token || creds.access_token));
  }

  getAuthUrl() {
    if (!this.oauth2Client) {
      throw new Error('Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.');
    }

    return this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: config.google.scopes
    });
  }

  async handleCallback(code) {
    if (!this.oauth2Client) {
      throw new Error('Google OAuth is not configured.');
    }

    const { tokens } = await this.oauth2Client.getToken(code);
    const existing = this._readStoredTokens() || {};
    const merged = { ...existing, ...tokens };
    this.oauth2Client.setCredentials(merged);
    this._saveTokens(merged);
    logger.success('Auth', 'Google account connected successfully! Tokens stored in data/tokens.json.');
    return merged;
  }

  disconnect() {
    if (fs.existsSync(config.tokenPath)) {
      fs.unlinkSync(config.tokenPath);
    }
    if (this.oauth2Client) {
      this.oauth2Client.setCredentials({});
    }
    logger.warn('Auth', 'Disconnected Google account and removed local tokens.');
  }

  getClient() {
    if (!this.isAuthenticated()) {
      throw new Error('Google account is not connected. Open the dashboard and click "Connect Google Account".');
    }
    return this.oauth2Client;
  }
}

module.exports = new GoogleAuthService();
