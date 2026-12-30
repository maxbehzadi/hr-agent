"""Bound request buffering before multipart/JSON parsing; no payload logging."""
import asyncio
from starlette.responses import JSONResponse


class RequestBoundary:
    def __init__(self, app, maximum=10 * 1024 * 1024 + 65536):
        self.app, self.maximum = app, maximum

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http':
            return await self.app(scope, receive, send)
        chunks = []
        total = 0
        try:
            async with asyncio.timeout(10):
                while True:
                    message = await receive()
                    if message['type'] == 'http.disconnect':
                        return
                    data = message.get('body', b'')
                    total += len(data)
                    if total > self.maximum or len(chunks) >= 1024:
                        return await JSONResponse({'status':'error','code':'too_large','message':'Request too large.'},413)(scope,receive,send)
                    chunks.append(data)
                    if not message.get('more_body', False):
                        break
        except TimeoutError:
            return await JSONResponse({'status':'error','code':'timeout','message':'Request upload timed out.'},408)(scope,receive,send)
        body = b''.join(chunks)
        first = True
        async def bounded_receive():
            nonlocal first
            if first:
                first = False
                return {'type':'http.request','body':body,'more_body':False}
            return await receive()
        started = False
        async def safe_send(message):
            nonlocal started
            if message['type']=='http.response.start':
                started = True
                message['headers'] = [*message.get('headers', []), (b'cache-control',b'no-store'), (b'x-content-type-options',b'nosniff')]
            await send(message)
        try:
            await self.app(scope, bounded_receive, safe_send)
        except Exception:
            if not started:
                await JSONResponse({'status':'error','code':'internal_error','message':'An internal error occurred.'},500)(scope,receive,send)
