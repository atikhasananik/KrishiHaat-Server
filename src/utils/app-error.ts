/**
 * Typed error thrown by services/middlewares. The central handler turns
 * it into the API-SPEC envelope; messages are safe for clients.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly errors?: Record<string, string>;

  constructor(
    statusCode: number,
    message: string,
    errors?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.errors = errors;
  }

  static badRequest(message: string, errors?: Record<string, string>) {
    return new AppError(400, message, errors);
  }

  static unauthorized(message = "Authentication required.") {
    return new AppError(401, message);
  }

  static forbidden(message = "You do not have access to this resource.") {
    return new AppError(403, message);
  }

  static notFound(message = "Resource not found.") {
    return new AppError(404, message);
  }

  static conflict(message: string) {
    return new AppError(409, message);
  }
}
