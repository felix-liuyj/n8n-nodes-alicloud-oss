const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { test } = require('node:test');
const OSS = require('ali-oss-v6');
const { AlicloudOss } = require('../dist/nodes/AlicloudOss/AlicloudOss.node.js');

// 在 SDK 构造好 PUT 请求之后拦截，测试不访问云端。
function runUpload(t, files, { continueOnFail = false, onRequest } = {}) {
	const stored = new Map();
	const items = files.map(({ bytes, mode, property = 'data' }, index) => {
		if (!bytes) return { json: {} };
		const binary = mode
			? { data: mode, id: mode + ':' + index }
			: { data: bytes.toString('base64') };
		if (binary.id) stored.set(binary.id, bytes);
		return { json: {}, binary: { [property]: binary } };
	});
	function assertBinaryData(index, property) {
		const binary = items[index].binary?.[property];
		if (!binary) throw new Error('缺少二进制输入');
		return binary;
	}

	const requests = [];
	t.mock.method(OSS.prototype, 'request', async (request) => {
		requests.push(request);
		await onRequest?.(request);
		return { res: { status: 200 } };
	});
	const result = new AlicloudOss().execute.call({
		getInputData: () => items,
		getCredentials: async () => ({
			region: 'oss-cn-shanghai',
			bucket: 'upload-test',
			accessKeyId: 'test',
			accessKeySecret: 'test',
		}),
		getNodeParameter(name, index) {
			const { key, property = 'data' } = files[index];
			return { operation: 'upload', objectKey: key, binaryPropertyName: property }[name];
		},
		helpers: {
			assertBinaryData,
			async getBinaryDataBuffer(index, property) {
				const binary = assertBinaryData(index, property);
				if (files[index].readError) throw new Error('无法读取文件');
				return binary.id ? stored.get(binary.id) : Buffer.from(binary.data, 'base64');
			},
		},
		continueOnFail: () => continueOnFail,
	});
	return { result, requests };
}

const files = [
	{ key: 'photo.png', bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]) },
	{ key: 'audio.wav', bytes: Buffer.from('5249464600ff008057415645', 'hex'), property: 'audio' },
	{ key: 'docs/file.pdf', bytes: Buffer.from('%PDF-1.7\n%\x80\xff\n%%EOF', 'latin1') },
	{ key: 'empty.bin', bytes: Buffer.alloc(0) },
];

for (const mode of [undefined, 'database', 'filesystem-v2']) {
	test((mode ?? 'Base64') + ' 批量上传保持原始字节和对象键', async (t) => {
		const { result, requests } = runUpload(
			t,
			files.map((file) => ({ ...file, mode })),
		);
		const [output] = await result;
		assert.equal(requests.length, files.length);
		assert.equal(output.length, files.length);
		files.forEach(({ key, bytes }, index) => {
			const { method, object, content } = requests[index];
			assert.equal(method, 'PUT');
			assert.equal(object, key);
			assert.ok(Buffer.isBuffer(content));
			assert.equal(content.length, bytes.length);
			assert.equal(
				createHash('sha256').update(content).digest('hex'),
				createHash('sha256').update(bytes).digest('hex'),
			);
			assert.deepEqual(output[index].json, {
				success: true,
				objectKey: key,
				url: 'https://upload-test.oss-cn-shanghai.aliyuncs.com/' + key,
			});
		});
	});
}

test('文件读取失败时停止执行，不发送存储标识', async (t) => {
	const { result, requests } = runUpload(t, [
		{ ...files[0], mode: 'filesystem-v2', readError: true },
		files[1],
	]);
	await assert.rejects(result, /无法读取文件/);
	assert.equal(requests.length, 0);
});

test('允许失败后继续时，缺失输入、读取失败和 PUT 失败各自返回错误，后续文件仍可上传', async (t) => {
	const { result, requests } = runUpload(
		t,
		[{ key: 'missing' }, { ...files[0], mode: 'database', readError: true }, files[1], files[2]],
		{
			continueOnFail: true,
			onRequest({ object }) {
				if (object === files[1].key) throw new Error('上传超时');
			},
		},
	);
	const [output] = await result;
	assert.deepEqual(
		output.slice(0, 3).map((item) => item.json),
		[{ error: '缺少二进制输入' }, { error: '无法读取文件' }, { error: '上传超时' }],
	);
	assert.deepEqual(
		requests.map((request) => request.object),
		[files[1].key, files[2].key],
	);
	assert.equal(output[3].json.success, true);
	assert.deepEqual(requests[1].content, files[2].bytes);
});
