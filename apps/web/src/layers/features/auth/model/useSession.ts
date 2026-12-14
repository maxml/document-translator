'use client';

import { useQuery } from '@tanstack/react-query';
import { currentAccount, isApiError, isConnectionLost, queryKeys, type ApiError } from '@/layers/shared/api';

export type SessionState =
  | { status: 'loading' }
  | { status: 'signed-in'; accountId: string }
  | { status: 'signed-out' }
  | { status: 'unreachable'; error: ApiError }
  | { status: 'failed'; error: ApiError };

/** Who is signed in, read from the httpOnly session cookie by asking the API; the browser holds no token. */
export function useSession(): { session: SessionState; confirmed: boolean; checkFailed: boolean; retry: () => void } {
  const query = useQuery({
    queryKey: queryKeys.session.me(),
    queryFn: currentAccount,
    retry: false,
    // Never trusted as fresh: another tab may have signed out and in as someone else, so the answer is asked again
    // whenever a screen mounts or the window regains focus.
    staleTime: 0,
  });
  let session: SessionState;
  const refused = query.isError && isApiError(query.error) && query.error.status === 401;
  if (query.data !== undefined && !refused) {
    // A later check that only failed to get an answer (a blip) does not take the page away from a person who is in.
    session = { status: 'signed-in', accountId: query.data.accountId };
  } else if (query.isError) {
    const error = query.error;
    if (isApiError(error) && error.status === 401) session = { status: 'signed-out' };
    else if (isConnectionLost(error)) session = { status: 'unreachable', error: error as ApiError };
    else session = { status: 'failed', error: error as ApiError };
  } else {
    session = { status: 'loading' };
  }
  // `confirmed` is true only when the latest check answered and none is in flight: a cached answer may be another
  // person's (another tab signed out and in), and after a failed check it stays unconfirmed. Anything that deletes
  // an account's data waits for it.
  // `checkFailed`: the latest check got no answer, so a cached account is held on trust that nothing can confirm.
  return {
    session,
    confirmed: query.isSuccess && !query.isFetching,
    checkFailed: query.isError,
    retry: () => void query.refetch(),
  };
}
