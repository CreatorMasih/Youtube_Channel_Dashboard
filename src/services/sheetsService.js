const { google } = require('googleapis');
const config = require('../config');
const googleAuth = require('./googleAuth');
const logger = require('../utils/logger');

const HEADERS = config.sheets.headers;

class SheetsService {
  constructor() {
    this.initializedSheetId = null;
  }

  _getSheets() {
    if (!config.sheets.spreadsheetId) {
      throw new Error('GOOGLE_SHEET_ID is not set in .env.');
    }
    return google.sheets({ version: 'v4', auth: googleAuth.getClient() });
  }

  /**
   * Ensures the configured tab exists and has the required header row.
   */
  async ensureSheetReady() {
    const sheets = this._getSheets();
    const spreadsheetId = config.sheets.spreadsheetId;
    const tabName = config.sheets.tabName;

    if (this.initializedSheetId === `${spreadsheetId}:${tabName}`) {
      return;
    }

    const meta = await sheets.spreadsheets.get({ spreadsheetId });
    const existingTab = (meta.data.sheets || []).find(
      (s) => s.properties && s.properties.title === tabName
    );

    if (!existingTab) {
      logger.info('Sheets', `Tab "${tabName}" not found. Creating it...`);
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: [{ addSheet: { properties: { title: tabName } } }]
        }
      });
    }

    const headerRange = `'${tabName}'!A1:G1`;
    const headerRes = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: headerRange
    });

    const firstRow = (headerRes.data.values && headerRes.data.values[0]) || [];
    if (firstRow.length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: headerRange,
        valueInputOption: 'RAW',
        requestBody: { values: [HEADERS] }
      });
      logger.success('Sheets', `Initialized header row in "${tabName}".`);
    }

    this.initializedSheetId = `${spreadsheetId}:${tabName}`;
  }

  /**
   * Fetches all queue rows from the Google Sheet.
   */
  async getAllRows() {
    await this.ensureSheetReady();
    const sheets = this._getSheets();
    const tabName = config.sheets.tabName;

    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: config.sheets.spreadsheetId,
      range: `'${tabName}'!A2:G`
    });

    const values = res.data.values || [];
    return values
      .map((row, idx) => ({
        rowNumber: idx + 2,
        fileId: (row[0] || '').trim(),
        title: (row[1] || '').trim(),
        driveLink: (row[2] || '').trim(),
        status: (row[3] || 'Pending').trim(),
        scheduledTime: (row[4] || '').trim(),
        youtubeUrl: (row[5] || '').trim(),
        errorLog: (row[6] || '').trim()
      }))
      .filter((item) => item.fileId);
  }

  /**
   * Appends new Drive videos that do not already exist in the Sheet.
   */
  async appendVideos(newVideos) {
    if (!newVideos.length) return 0;
    await this.ensureSheetReady();
    const sheets = this._getSheets();
    const tabName = config.sheets.tabName;

    const rows = newVideos.map((v) => [
      v.fileId,
      v.title,
      v.driveLink,
      v.status || 'Pending',
      v.scheduledTime || '',
      v.youtubeUrl || '',
      v.errorLog || ''
    ]);

    await sheets.spreadsheets.values.append({
      spreadsheetId: config.sheets.spreadsheetId,
      range: `'${tabName}'!A:G`,
      valueInputOption: 'USER_ENTERED',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: rows }
    });

    logger.success('Sheets', `Added ${rows.length} new video(s) to Google Sheet.`);
    return rows.length;
  }

  /**
   * Updates fields of an existing row by its 1-based Sheets rowNumber.
   */
  async updateRow(rowNumber, patch) {
    await this.ensureSheetReady();
    const sheets = this._getSheets();
    const tabName = config.sheets.tabName;

    const currentRes = await sheets.spreadsheets.values.get({
      spreadsheetId: config.sheets.spreadsheetId,
      range: `'${tabName}'!A${rowNumber}:G${rowNumber}`
    });

    const existing = (currentRes.data.values && currentRes.data.values[0]) || [];
    const merged = [
      patch.fileId !== undefined ? patch.fileId : existing[0] || '',
      patch.title !== undefined ? patch.title : existing[1] || '',
      patch.driveLink !== undefined ? patch.driveLink : existing[2] || '',
      patch.status !== undefined ? patch.status : existing[3] || 'Pending',
      patch.scheduledTime !== undefined ? patch.scheduledTime : existing[4] || '',
      patch.youtubeUrl !== undefined ? patch.youtubeUrl : existing[5] || '',
      patch.errorLog !== undefined ? patch.errorLog : existing[6] || ''
    ];

    await sheets.spreadsheets.values.update({
      spreadsheetId: config.sheets.spreadsheetId,
      range: `'${tabName}'!A${rowNumber}:G${rowNumber}`,
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [merged] }
    });
  }
}

module.exports = new SheetsService();
