export const dynamic = 'force-dynamic';

export async function GET(request) {
  if (!(request.headers.get('cookie') ?? '').includes('session=probe')) {
    return new Response('unauthorized', { status: 401 });
  }
  const encoder = new TextEncoder();
  let n = 0;
  const stream = new ReadableStream({
    start(controller) {
      const timer = setInterval(() => {
        n += 1;
        controller.enqueue(encoder.encode(`id: ${n}\ndata: ${JSON.stringify({ progress: n * 25 })}\n\n`));
        if (n === 4) {
          clearInterval(timer);
          controller.close();
        }
      }, 50);
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' } });
}
