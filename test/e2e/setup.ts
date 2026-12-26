// Each e2e run keeps its Redis keys (rate-limit counters, queues) apart from the dev server's
// and from earlier runs; global-setup.ts deletes them afterwards.
process.env.REDIS_KEY_PREFIX = `etaan-e2e:${process.pid}-${Date.now()}:`;
// One line per request would bury the test output.
process.env.REQUEST_LOGGING = 'false';
// The tests share the dev database: its old bags and photos aren't theirs to clean up.
process.env.UPKEEP_ENABLED = 'false';
// As with the newest storefront.
process.env.OVERVIEW_NEW_FIGURES = 'true';
