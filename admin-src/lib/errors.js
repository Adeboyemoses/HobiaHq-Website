/* Plain-language messages for the error codes the admin API returns. */
export const MESSAGES = {
  network: 'Could not reach the server. Check your connection and try again.',
  invalid_code: 'That code is wrong or has expired. Check the latest email, or ask for a new code.',
  rate_limited: 'Too many attempts. Wait a while, then try again.',
  challenge_required: 'Complete the security check, then try again.',
  challenge_failed: 'The security check did not pass. Try it again.',
  challenge_unavailable: 'Sign-in is unavailable right now. Try again in a few minutes.',
  unauthorized: 'Your session has ended. Sign in again.',
  csrf: 'The request was blocked. Reload the page and try again.',
  forbidden: 'Only an admin can do that.',
  invalid_email: 'Enter a valid email address.',
  invalid_name: 'Enter a name (up to 120 characters).',
  invalid_role: 'Choose a role: admin or editor.',
  exists: 'That person is already on the list.',
  not_found: 'That item no longer exists. Reload the page.',
  cannot_remove_self: 'You cannot remove yourself.',
  last_admin: 'You cannot remove the last admin.',
  bad_request: 'The request was not understood. Reload the page and try again.',
  invalid_json: 'The request was not understood. Reload the page and try again.',
  conflict: 'Someone else changed this article. Reload to see their version.',
  invalid_slug: 'Check the address: use lowercase letters, numbers and single hyphens only.',
  blocked: 'Fix the items marked as blocking, then publish.',
  invalid_at: 'That publish time is not valid.',
  scheduled_live: 'A live article cannot be scheduled. Publish it now instead.',
  too_large: 'That photo is too large. Please choose one under 5 MB.',
  bad_type: 'Please choose a JPEG, PNG or WebP photo.',
  type_mismatch: 'That file is not the kind of photo it says it is. Please choose a different JPEG, PNG or WebP photo.',
  live: 'Unpublish the article before deleting it.'
};

export function errorMessage(err) {
  const code = err?.code, status = err?.status;
  if (code === 'invalid_doc' && Array.isArray(err.messages) && err.messages.length) return err.messages.join(' ');
  if (code === 'invalid_slug' && typeof err.data?.message === 'string' && err.data.message) return err.data.message;
  if (code && MESSAGES[code]) return MESSAGES[code];
  if (status === 429) return MESSAGES.rate_limited;
  if (status === 401) return MESSAGES.unauthorized;
  if (typeof status === 'number' && status > 0) return `Something went wrong (HTTP ${status}). Try again.`;
  return 'Something went wrong. Try again.';
}
