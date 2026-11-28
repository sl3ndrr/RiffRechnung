export const testPort = Number(process.env.RIFF_TEST_PORT ?? '4173')
export const testOrigin = `http://127.0.0.1:${testPort}`
export const smokePort = Number(process.env.RIFF_SMOKE_PORT ?? '4174')
export const smokeOrigin = `http://127.0.0.1:${smokePort}`
