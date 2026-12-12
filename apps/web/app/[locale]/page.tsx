import { TranslatePage } from '@/layers/views/translate';

// `app/**` stays Next-routes-only (ADR-0005 §3.1, Variant A): the route is a thin shell
// around the `TranslatePage` view. The person who is not signed in is sent to sign in.
export default function Page() {
  return <TranslatePage />;
}
