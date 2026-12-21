// Shared error type for capture failures. The code and target fields feed the
// documented manifest error shape; anything else that escapes is a bug, not a
// result, and surfaces as a crash rather than a quiet exit 1.
export class CaptureError extends Error {
  /**
   * @param {'target_unreachable'|'no_device'|'tool_failed'} code
   * @param {string} message
   * @param {'web'|'android'|'windows'|'linux'} target
   */
  constructor(code, message, target) {
    super(message);
    this.name = 'CaptureError';
    this.code = code;
    this.target = target;
  }
}

export const ERROR_CODES = Object.freeze(['target_unreachable', 'no_device', 'tool_failed']);
