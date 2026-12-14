export async function GET(request) {
  const signedIn = (request.headers.get('cookie') ?? '').includes('session=probe');
  return Response.json({ signedIn }, { status: signedIn ? 200 : 401 });
}
