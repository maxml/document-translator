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
export function useSession(): { session: SessionState; retry: () => void } {
  const query = useQuery({
    queryKey: queryKeys.session.me(),
    queryFn: currentAccount,
    retry: false,
    staleTime: 30_000,
  });
  let session: SessionState;
  if (query.isSuccess) {
    session = { status: 'signed-in', accountId: query.data.accountId };
  } else if (query.isError) {
    const error = query.error;
    if (isApiError(error) && error.status === 401) session = { status: 'signed-out' };
    else if (isConnectionLost(error)) session = { status: 'unreachable', error: error as ApiError };
    else session = { status: 'failed', error: error as ApiError };
  } else {
    session = { status: 'loading' };
  }
  return { session, retry: () => void query.refetch() };
}
