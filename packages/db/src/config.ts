// Pool size and session settings shared by the package.
/**
 * The one explicit pool size of the package: 10 connections per process.
 * With a connection wait of 4 seconds this passes 50 concurrent 300 ms transactions.
 */
export const DB_POOL_SIZE = 10;

// Every pooled connection runs with this session time zone.
export const DB_SESSION_TIME_ZONE = 'UTC';
