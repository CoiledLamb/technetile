export class GeometryError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'GeometryError';
    this.code = code;
  }
}