export class FeedLoginRequiredError extends Error {
  readonly code = "FEED_LOGIN_REQUIRED"
  readonly loginUrl: string

  constructor(loginUrl: string) {
    super("Feed login required.")
    this.name = "FeedLoginRequiredError"
    this.loginUrl = loginUrl
  }
}
