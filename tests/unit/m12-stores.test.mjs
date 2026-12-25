// M12, S3 and Nextcloud: signing, addresses, and what an answer means (docs/DECISIONS.md 46).
import { suite } from '../lib/assert.mjs'
import { s3Address, s3Encode, s3Sign } from '../../src/platform/s3.js'
import { cloudFolder, s3Error } from '../../src/platform/stores.js'
import { signatureOf } from '../lib/stores.mjs'

const t = suite('m12-stores (unit)')

// The two examples of the S3 documentation that sign just these headers ("Signature Calculations … Examples")
const app = { region: 'us-east-1', key: 'AKIAIOSFODNN7EXAMPLE', secret: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }
const at = new Date('2013-05-24T00:00:00Z')
const signed = async (url) => (await s3Sign(app, 'GET', new URL(url), '', at)).Authorization.split('Signature=')[1]
t.eq(await signed('https://examplebucket.s3.amazonaws.com/?lifecycle='), 'fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543', 'the signature of the documentation, bucket lifecycle')
t.eq(await signed('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'), '34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7', 'and of the list of objects')

const url = s3Address({ endpoint: 'https://s3.example/', bucket: 'plans' }, "Pläne 2027/Mein (neu)+it's.html")
t.eq(url.href, 'https://s3.example/plans/Pl%C3%A4ne%202027/Mein%20%28neu%29%2Bit%27s.html', 'a key in an address: encoded as S3 signs it, its slashes left')
t.eq(s3Encode('a b/ü*'), 'a%20b%2F%C3%BC%2A', 's3Encode')
for (const [what, body] of [['text', 'grün'], ['a Blob, as the engine writes it', new Blob(['grün'])]]) {
  const headers = await s3Sign(app, 'PUT', url, body, at)
  const want = signatureOf({ method: 'PUT', path: url.pathname, headers: { host: url.host, authorization: headers.Authorization, ...headers }, body: 'grün', ...app })
  t.eq(headers.Authorization.split('Signature=')[1], want, 'a write is signed over its body: ' + what)
}

const code = (status, said, more) => (s3Error({ status, text: said ? '<Error><Code>' + said + '</Code></Error>' : '', ...more }) || {}).code
t.eq([code(200), code(412), code(409, 'ConditionalRequestConflict'), code(404, 'NoSuchKey'), code(503, 'SlowDown')], [undefined, 'E_SERVER_MOVED', 'E_SERVER_MOVED', 'E_SERVER_GONE', 'E_SERVER_DOWN'], 'answers of S3')
t.eq([code(403), code(403, 'SignatureDoesNotMatch'), code(403, 'AccessDenied'), code(403, 'RequestTimeTooSkewed'), code(404, 'NoSuchBucket'), code(301, 'PermanentRedirect'), code(401, '', { redirected: true })], ['E_SERVER_AUTH', 'E_SERVER_AUTH', 'E_SERVER_REFUSED', 'E_SERVER_REFUSED', 'E_SERVER_REFUSED', 'E_SERVER_REFUSED', 'E_SERVER_REFUSED'], 'refusals: only a key that is not accepted asks for the key again')

const folder = (address, user = 'ann') => cloudFolder(address, user, 'file:///plan.html')
const want = 'https://c.example/remote.php/dav/files/ann/'
t.eq(['https://c.example', 'https://c.example/', 'https://c.example/index.php/apps/files', 'https://c.example/apps/files/files', 'https://c.example/remote.php/webdav', 'https://c.example/remote.php/dav/files/ann'].map((a) => folder(a)), Array(6).fill(want), 'the address of a Nextcloud, however it is given')
t.eq([folder('https://c.example/remote.php/dav/files/ann/Plans 1/'), folder('https://c.example/remote.php/webdav/Plans'), folder('https://x.example/cloud', 'a b@c')], [want + 'Plans%201/', want + 'Plans/', 'https://x.example/cloud/remote.php/dav/files/a%20b%40c/'], 'a folder in it, one below a path, a user name with signs')
for (const [address, why] of [['http://c.example', 'https://'], ['c.example', 'for example'], ['https://u:p@c.example', 'fields of their own']]) {
  let err = {}
  try {
    folder(address)
  } catch (e) {
    err = e
  }
  t.ok(err.code === 'E_VALIDATION' && err.message.includes(why), 'refused: ' + address)
}

t.done()
