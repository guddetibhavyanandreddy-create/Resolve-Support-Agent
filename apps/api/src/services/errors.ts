/** Business-rule failure. The message is safe to show to the model (or an admin) so they can correct course. */
export class DomainError extends Error {
  constructor(
    message: string,
    public readonly status = 409,
  ) {
    super(message);
  }
}
