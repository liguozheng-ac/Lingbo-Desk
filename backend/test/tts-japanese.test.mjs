import test from 'node:test';
import assert from 'node:assert/strict';
import { buffer } from 'node:stream/consumers';
import { streamTTS } from '../../speech/adapters/tts-providers.mjs';

function capture(t) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(options.body).req_params);
    return new Response('audio', { headers: { 'content-type': 'audio/mpeg' } });
  });
  return async (text, language, voiceId) => {
    const input = Object.freeze({ provider: 'doubao', text, language, voiceId,
      keys: Object.freeze({ doubaoKey: 'test-only', doubaoSpeechRate: 15 }) });
    const output = await streamTTS(input);
    assert.equal((await buffer(output)).toString(), 'audio');
    assert.equal(input.text, text);
    return requests.at(-1);
  };
}

test('quote amounts use local currency names in speech without mutating identifiers or stored text', async t=>{
  const request=capture(t)
  assert.equal((await request('运费 36 CNY、600 JPY。','zh')).text,'运费 36元人民币、600日元。')
  assert.equal((await request('送料 600 JPY、合計 34,800 JPY。','ja')).text,'送料 600円、合計 34,800円。')
  assert.equal((await request('単価128.50 CNY。','ja-JP')).text,'単価128.50人民元。')
  const codes='JPY/CNY 和 CNY，LB-1215JPY，600JPY.md，200 JPY/CNY'
  assert.equal((await request(codes,'zh-CN')).text,codes)
  assert.equal((await request('600 JPY','en')).text,'600 JPY')
})

test('Vivi reads a leading Japanese meeting date in kana only in the outbound synthesis request', async t => {
  const request = capture(t);
  const r = await request('明日の会議は何時ですか。', 'ja');
  assert.equal(r.text, 'あしたの会議は何時ですか。');
  assert.equal(r.speaker, 'zh_female_vv_uranus_bigtts');
  assert.equal(r.audio_params.speech_rate, 15);
  assert.equal(JSON.parse(r.additions).explicit_language, 'ja');
  const long = await request('  明日の会議は午前十時です。「明日の会議」は件名です。', 'ja-JP');
  assert.equal(long.text, '  あしたの会議は午前十時です。「明日の会議」は件名です。');
});

test('Vivi leaves other readings, names, quoted content and later occurrences intact', async t => {
  const request = capture(t);
  for (const text of ['西の会議は何時ですか。', '明日香さんの会議です。', '明日は雨です。',
    '「明日の会議」は件名です。', 'すみません、明日の会議は何時ですか。', 'あしたの会議です。',
    '明日の会議.md', '明日の会議録を開いて。', '見積書の納期と送料を確認してください。']) {
    assert.equal((await request(text, 'ja')).text, text);
  }
});

test('no pronunciation changes for another language or another Doubao voice', async t => {
  const request = capture(t);
  const text = '明日の会議は何時ですか。';
  for (const language of ['zh', 'en', undefined]) {
    assert.equal((await request(text, language)).text, text);
  }
  const other = await request(text, 'ja', 'zh_female_xiaohe_uranus_bigtts');
  assert.equal(other.text, text);
  assert.equal(other.speaker, 'zh_female_xiaohe_uranus_bigtts');
});
