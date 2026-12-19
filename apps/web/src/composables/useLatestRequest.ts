import { onScopeDispose, watch } from 'vue';
import { session } from '../stores/session';

// A view owns one controller per independent read. Check signal.aborted before
// committing too: cancellation can race with parsing a completed response.
export function useLatestRequest() {
  let controller = new AbortController();
  const cancel = () => controller.abort();
  watch(() => session.user, cancel, { flush: 'sync' });
  onScopeDispose(cancel);

  return {
    get signal() { return controller.signal; },
    cancel,
    begin() {
      cancel();
      controller = new AbortController();
      return controller.signal;
    }
  };
}
