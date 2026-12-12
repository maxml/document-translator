# Rate limits

The API allows 60 requests per minute for each key. When you send more, the server answers with the status `429` and the header `Retry-After`.

Wait for the number of seconds in that header before you try again. Do not retry in a tight loop, because every refused request still counts toward the limit.

Keys for the test environment have a lower limit of 10 requests per minute.
