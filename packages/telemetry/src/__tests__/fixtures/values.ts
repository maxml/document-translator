// Distinctive fixture values. Short strings such as `abc` can appear inside hex
// trace ids by accident, so every value carries a marker that cannot.
export const V = {
  authorization: 'Bearer AUTHVAL_7f3k',
  authorizationRaw: 'AUTHVAL_7f3k',
  cookie: 'sid=COOKIEVAL_7f3k',
  cookieRaw: 'COOKIEVAL_7f3k',
  password: 'PASSVAL_7f3k',
  email: 'mail7f3k@example.test',
  phone: 'PHONEVAL_7f3k',
  queryToken: 'QTOKVAL_7f3k',
  bodyMarker: 'MARKER_BODY',
  otlpHeader: 'OTLPHDRVAL_7f3k',
  ingestToken: 'INGESTVAL_7f3k',
  resourceSecret: 'RESSECRETVAL_7f3k',
} as const;
