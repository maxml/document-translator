import { AdminConsole } from './AdminConsole';

// Read PUBLIC_API_URL on every request, so one image serves any environment.
export const dynamic = 'force-dynamic';

export default function Page() {
  return <AdminConsole apiUrl={process.env.PUBLIC_API_URL ?? 'http://localhost:4000'} />;
}
