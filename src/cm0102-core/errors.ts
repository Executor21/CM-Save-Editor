/** Every error the library throws on purpose. `code` lets an app show its own message. */
export class CMError extends Error {
  constructor(message: string, readonly code: string = "cm") {
    super(message);
    this.name = "CMError";
  }
}
