// Health check endpoint for the administrator application.
export const dynamic = 'force-dynamic';

// Returns a minimal JSON payload so orchestrators can verify availability.
export function GET(): Response {
  return new Response(
    JSON.stringify({ status: 'ok', service: 'admin' }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
    },
  );
}
