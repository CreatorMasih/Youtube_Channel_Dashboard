const EventEmitter = require('events');

const MAX_LOGS = 400;

class Logger extends EventEmitter {
  constructor() {
    super();
    this.logs = [];
    this.nextId = 1;
  }

  _push(level, scope, message, meta = null) {
    const entry = {
      id: this.nextId++,
      timestamp: new Date().toISOString(),
      level,
      scope,
      message,
      meta
    };

    this.logs.push(entry);
    if (this.logs.length > MAX_LOGS) {
      this.logs.shift();
    }

    const prefix = `[${entry.timestamp}] [${level.toUpperCase()}] [${scope}]`;
    if (level === 'error') {
      console.error(prefix, message, meta || '');
    } else if (level === 'warn') {
      console.warn(prefix, message, meta || '');
    } else {
      console.log(prefix, message, meta || '');
    }

    this.emit('log', entry);
    return entry;
  }

  info(scope, message, meta) {
    return this._push('info', scope, message, meta);
  }

  success(scope, message, meta) {
    return this._push('success', scope, message, meta);
  }

  warn(scope, message, meta) {
    return this._push('warn', scope, message, meta);
  }

  error(scope, message, meta) {
    return this._push('error', scope, message, meta);
  }

  getRecent(limit = 200) {
    return this.logs.slice(-limit);
  }

  clear() {
    this.logs = [];
    this.emit('clear');
  }
}

module.exports = new Logger();
