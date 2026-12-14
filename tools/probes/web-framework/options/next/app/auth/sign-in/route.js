export async function POST() {
  return new Response(null, {
    status: 303,
    headers: { Location: '/jobs/demo', 'Set-Cookie': 'session=probe; Path=/; HttpOnly' },
  });
}
