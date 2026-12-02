/**
 * Which status messages wait to be read. Most appear for long enough to read and fade; a problem
 * stays until it's closed, and so does the end of something that was waited for in the background.
 */

/** A message about something that went wrong. */
export const PROBLEM = /^(Couldn’t|Couldn't|Can’t|Can't|You no longer|That (board|link) |Something went wrong)|(failed|error)/i

/**
 * The end of something that was waited for in the background: a meeting's review takes minutes,
 * and whoever asked for it has looked away by then.
 */
const WAITED_FOR = /^Reviewed “/

/** Whether a status message stays until it's closed rather than fading. */
export const staysUntilClosed = (status: string) => PROBLEM.test(status) || WAITED_FOR.test(status)
