import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const base = new URL(process.env.GATEWAY_TEST_URL ?? 'http://localhost:3000');
if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) throw new Error('Run against the local test database.');
const root = '/api/v1/users/me/applications';
const enrollment = process.env.APP_ENROLLMENT_TOKEN;

async function request(path, method, expected, body, token, headers = {}) {
  const response = await fetch(new URL(path, base), {
    method, signal: AbortSignal.timeout(10_000),
    headers: {
      ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
  return result;
}

async function account() {
  const result = await request('/api/v1/auth/register', 'POST', 201, {
    email: `${randomUUID()}@example.test`, password: 'Local-fixture-Password!42',
    first_name: 'Local', last_name: 'Fixture',
  }, undefined, enrollment ? { 'x-enrollment-token': enrollment } : {});
  return result.tokens.access_token;
}

const first = await account();
const second = await account();
// Two independent editor copies with overlapping months and a private skill list.
const resumes = '/api/v1/users/me/resumes';
const role = {position:'Developer',start:'2024-01',end:'2024-09',description:'API'};
const details = {companies:[{name:'Example', roles:[role,{...role,position:'QA',start:'2024-06',end:'2024-12'}]}],
  skills:['SQL','REST API'],education:'School'};
const draft = {title:'Example',about:'Bio',visibility:3,details};
const copies = [];
try {
  for (let i=0;i<2;i++) copies.push(await request(resumes,'POST',201,draft,first));
  const [copy,other] = copies;
  assert.equal(copy.total_experience_months,12);
  const path = resumes + '/' + copy.id + '/text';
  const edit = {title:'Changed',about:'',details:{companies:[],skills:['Go','go'],education:''}};
  await request(path,'PATCH',404,edit,second);
  const changed = await request(path,'PATCH',200,edit,first);
  assert.deepEqual(changed.details.skills,['Go']);
  assert.equal(changed.total_experience_months,0);
  assert.deepEqual(changed.details.companies,[]);
  const original = await request(resumes + '/' + other.id,'GET',200,undefined,first);
  assert.deepEqual(original.details,details);
} finally {
  for (const copy of copies) await request(resumes + '/' + copy.id,'DELETE',200,undefined,first);
}

await request(root, 'GET', 401);
const empty = await request(root, 'GET', 200, undefined, first);
assert.equal(empty.settings.mode, 'draft');
assert.equal(empty.settings.minimum_match, 85);
assert.equal(empty.settings.daily_limit, 5);
const fixture = { url: 'https://spb.hh.ru/vacancy/123456789?from=email', title: 'Node.js developer' };
const a = await request(root + '/vacancies', 'POST', 201, fixture, first);
const duplicate = await request(root + '/vacancies', 'POST', 201, { ...fixture, url: 'https://hh.ru/vacancy/123456789' }, first);
assert.equal(a.id, duplicate.id);
assert.equal(a.url, 'https://hh.ru/vacancy/123456789');
const foreign = await request(root, 'GET', 200, undefined, second);
assert.equal(foreign.vacancies.length, 0);
const letterUrl = root + '/vacancies/' + a.id + '/letter';
await request(letterUrl, 'PUT', 404, { cover_letter: 'Не моя вакансия' }, second);
const saved = await request(letterUrl, 'PUT', 200, { cover_letter: 'Здравствуйте! Тестовый черновик.' }, first);
assert.equal(saved.state, 'draft');
assert.equal(saved.cover_letter, 'Здравствуйте! Тестовый черновик.');
console.log('Applications smoke passed');
