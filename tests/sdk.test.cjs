const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { buffer } = require('node:stream/consumers');
const OSS = require('ali-oss-v6');
const { AlicloudOss } = require('../dist/nodes/AlicloudOss/AlicloudOss.node.js');
const { groups } = require('../dist/nodes/AlicloudOss/sdkMethods.js');

const payload = Buffer.from([0, 255, 22, 18]);
const node = new AlicloudOss();
const bucket = 'sdk-test';
test('真实 HTTP 请求支持二进制流、分页 XML、拒绝访问和空结果', async (t) => {
	const requests = [];
	const server = createServer(async (req, res) => {
		const url = new URL(req.url, 'http://localhost');
		requests.push({ method: req.method, url, body: await buffer(req) });
		if (req.method === 'PUT') return res.writeHead(200, { etag: 'abc' }).end();
		if (url.pathname === '/deny')
			return res
				.writeHead(403)
				.end('<Error><Code>AccessDenied</Code><Message>private</Message></Error>');
		if (url.pathname !== '/')
			return res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(payload);
		const page = url.searchParams.has('continuation-token')
			? '<KeyCount>0</KeyCount><IsTruncated>false</IsTruncated>'
			: '<KeyCount>1</KeyCount><IsTruncated>true</IsTruncated><NextContinuationToken>page2</NextContinuationToken><Contents><Key>a&amp;b</Key><Size>4</Size></Contents>';
		res
			.writeHead(200, { 'content-type': 'application/xml' })
			.end('<ListBucketResult>' + page + '</ListBucketResult>');
	});
	server.listen(0, '127.0.0.1');
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});
	await once(server, 'listening');
	const options = { endpoint: 'http://127.0.0.1:' + server.address().port };
	t.diagnostic('loopback ' + server.address().port);
	for (const method of ['put', 'putStream']) {
		await invoke('transfer', method, { name: 'a.bin' }, options);
		assert.deepEqual(requests.at(-1).body, payload);
	}
	for (const method of ['get', 'getStream']) {
		const [[item]] = await invoke('transfer', method, { name: 'a.bin' }, options);
		assert.deepEqual(item.binary.file.data, payload);
	}
	const [[first]] = await invoke(
		'object',
		'listV2',
		{ query: { prefix: 'docs/', 'max-keys': 1 } },
		options,
	);
	assert.equal(first.json.result.objects[0].name, 'a&b');
	assert.equal(requests.at(-1).url.searchParams.get('prefix'), 'docs/');
	const [[last]] = await invoke(
		'object',
		'listV2',
		{ query: { continuationToken: first.json.result.nextContinuationToken } },
		options,
	);
	assert.deepEqual(last.json.result.objects, []);
	assert.equal(last.json.result.isTruncated, false);
	await assert.rejects(invoke('transfer', 'get', { name: 'deny' }, options), /403 AccessDenied/);
});

function invoke(category, method, args, options = {}) {
	const parameters = {
		operation: 'sdk',
		sdkCategory: category,
		['sdkMethod_' + category]: method,
		['sdkConfirm_' + category]: options.confirm ?? method,
		['sdkBinary_' + category + '_upload']: 'file',
		['sdkBinary_' + category + '_download']: 'file',
		...options.parameters,
	};
	const inputs = options.items ?? [args];
	return node.execute.call({
		getNode: () => ({ parameters: options.raw ?? parameters }),
		getInputData: () => inputs.map(() => ({ json: {} })),
		getCredentials: async () => ({
			bucket,
			region: 'oss-cn-shanghai',
			accessKeyId: 'test',
			accessKeySecret: 'test',
			endpoint: options.endpoint,
		}),
		getNodeParameter: (key, i) => (key === 'sdkArguments' ? inputs[i] : parameters[key]),
		continueOnFail: () => Boolean(options.keepGoing),
		helpers: {
			assertBinaryData(i, key) {
				assert.equal(key, 'file');
			},
			getBinaryDataBuffer: async () => payload,
			prepareBinaryData: async (data, fileName, mimeType) => ({
				fileName,
				mimeType,
				data: Buffer.isBuffer(data) ? data : await buffer(data),
			}),
		},
	});
}

const examples = {
	name: 'folder/file.bin',
	sourceName: 'source.bin',
	targetName: 'target.bin',
	names: ['a', 'b'],
	tags: { env: 'test' },
	meta: { title: 'test' },
	uploadId: 'id',
	partNo: 1,
	parts: [{ number: 1, etag: 'abc' }],
	id: 'channel',
	startTime: 1,
	endTime: 10,
	inventoryId: 'inventory',
	taskId: 'task',
	url: 'https://example.com/public.png',
	process: 'image/resize,w_30',
};

// 保留官方 SDK 的参数转换、XML 解析和签名，只替换最后的网络传输。
function response(method, req) {
	const headers = {
		'content-type': 'application/octet-stream',
		'content-length': '102400',
		etag: 'abc',
		'x-oss-request-id': 'req',
		'x-oss-symlink-target': 'file',
		authorization: 'must-not-appear',
	};
	const res = { status: 200, headers, data: Buffer.from('{}') };
	const inventory = {
		Filter: { Prefix: '' },
		Destination: { OSSBucketDestination: { Bucket: bucket, RoleArn: 'role' } },
		Schedule: { Frequency: 'Daily' },
	};
	let data = {
		Key: 'file',
		UploadId: 'id',
		Bucket: bucket,
		Status: 'Enabled',
		Owner: { ID: 'owner' },
		AccessControlList: { Grant: 'private' },
		RefererList: {},
		InventoryConfiguration: [inventory],
		Deleted: [{ Key: 'a' }],
	};
	if (method === 'getBucketInventory') data = inventory;
	if (method === 'listBuckets')
		data = Buffer.from(
			'<ListAllMyBucketsResult><Owner><ID>test</ID></Owner><Buckets/></ListAllMyBucketsResult>',
		);
	if (method === 'postAsyncFetch') data = { TaskId: 'test' };
	if (method === 'getAsyncFetch') data = { TaskInfo: { Object: 'file', Url: 'must-not-appear' } };
	if (method === 'getObjectTagging' || method === 'getBucketTags')
		data = Buffer.from(
			'<Tagging><TagSet><Tag><Key>env</Key><Value>a&amp;b</Value></Tag></TagSet></Tagging>',
		);
	if (method === 'get') data = payload;
	return { status: 200, headers, res: req.customResponse ? Readable.from(payload) : res, data };
}

for (const group of groups) {
	for (const method of group.methods) {
		test(group.id + ' / ' + method.name + ' 的参数、请求和输出', async (t) => {
			const requests = [];
			t.mock.method(OSS.prototype, 'request', async (req) => {
				requests.push(req);
				if (req.stream) req.content = await buffer(req.stream);
				return response(method.name, req);
			});
			const args = Object.fromEntries(
				method.fields.filter((k) => !k.endsWith('?')).map((k) => [k, examples[k]]),
			);
			const [[item]] = await invoke(group.id, method.name, JSON.stringify(args));
			assert.equal(item.json.method, method.name);
			assert.deepEqual(item.pairedItem, { item: 0 });
			assert.ok(!JSON.stringify(item).includes('must-not-appear'));
			if (group.id !== 'url' && method.name !== 'getBucket') assert.ok(requests.length);
			for (const req of requests) {
				assert.equal(req.bucket, method.name === 'listBuckets' ? '' : bucket);
				if (group.id === 'bucket') assert.equal(req.method, 'GET');
				if (method.access === 'read' || method.access === 'download')
					assert.ok(['GET', 'HEAD'].includes(req.method));
				if (['DELETE', 'PUT'].includes(req.method)) assert.ok(req.object);
			}
			if (method.access === 'upload') assert.deepEqual(requests[0].content, payload);
			if (method.access === 'download') assert.deepEqual(item.binary.file.data, payload);
			if (method.access === 'sign') {
				const url = new URL(item.json.result.value);
				assert.equal(url.hostname, bucket + '.oss-cn-shanghai.aliyuncs.com');
				assert.ok(url.searchParams.has('Signature') || url.searchParams.has('x-oss-signature'));
			}
			if (method.name === 'deleteMulti') assert.deepEqual(item.json.result.unconfirmed, ['b']);
			if (method.name === 'postAsyncFetch') assert.equal(item.json.result.taskId, 'test');
			if (method.name === 'getAsyncFetch') assert.equal(item.json.result.taskInfo.object, 'file');
			if (method.name === 'getObjectTagging') assert.equal(item.json.result.tag.env, 'a&b');
		});
	}
}

test('每种写入和签名必须逐方法明确确认，禁用表达式确认', async (t) => {
	const spy = t.mock.method(OSS.prototype, 'request', async () => {
		throw new Error('unexpected');
	});
	for (const g of groups)
		for (const method of g.methods) {
			if (!['write', 'upload', 'sign'].includes(method.access)) continue;
			for (const options of [
				{ confirm: '' },
				{ confirm: 'other' },
				{ raw: { ['sdkConfirm_' + g.id]: '={{ $json.method }}' } },
			]) {
				await assert.rejects(invoke(g.id, method.name, {}, options), /确认框/);
			}
		}
	assert.equal(spy.mock.callCount(), 0);
});

test('拒绝越权方法、跨 Bucket、文件路径、空键和任意请求选项', async (t) => {
	const spy = t.mock.method(OSS.prototype, 'request', async () => {
		throw new Error('unexpected');
	});
	const excluded = Object.getOwnPropertyNames(OSS.prototype).filter(
		(k) =>
			/Bucket|Channel|ACL|^request$|^authorization|^signature$/.test(k) && !/^(get|list)/.test(k),
	);
	for (const name of [
		...excluded,
		'constructor',
		'__proto__',
		'_deleteFileSafe',
		'useBucket',
		'setBucket',
		'signPostObjectPolicyV4',
	]) {
		for (const group of groups) await assert.rejects(invoke(group.id, name, {}), /未开放/);
	}
	for (const [group, method, args] of [
		['object', 'put', {}],
		['object', 'postAsyncFetch', { name: 'x', url: 'file:///tmp/local' }],
		['object', 'postAsyncFetch', { name: 'x', url: 'https://127.0.0.1/a' }],
		['object', 'delete', { name: '/' }],
		['object', 'delete', { name: 'abc/..' }],
		['object', 'deleteMulti', { names: ['a', ''] }],
		['object', 'copy', { name: 'x', sourceName: '/other/a' }],
		['object', 'list', { query: { policy: '' } }],
		['object', 'list', '{"query":{"__proto__":{}}}'],
		['object', 'listV2', '[1]'],
		['object', 'head', '{'],
		['bucket', 'getBucketInfo', { bucket: 'other' }],
		['transfer', 'get', { name: 'a', file: 'local' }],
		['transfer', 'put', { name: 'a', options: { headers: {} } }],
		['transfer', 'get', { name: 'a', options: { process: 'image/resize,w_1|sys/saveas' } }],
		['transfer', 'put', { name: 'x', options: { subres: { acl: '' } } }],
		['multipart', 'multipartUpload', { name: 'x', options: { checkpoint: { file: 'local' } } }],
		['multipart', 'uploadPart', { name: 'x', uploadId: 'id', partNo: 1, end: 100 }],
		[
			'multipart',
			'completeMultipartUpload',
			{ name: 'x', uploadId: 'id', parts: [{ number: 1, etag: '<part>' }] },
		],
		['url', 'signatureUrlV4', { name: 'a', expires: 3601 }],
		['url', 'signatureUrl', { name: 'a', method: 'PUT' }],
	])
		await assert.rejects(invoke(group, method, args), /参数|未开放|需要|路径|范围|处理|分片|JSON/);
	for (const operation of ['delete', 'upload', 'download']) {
		await assert.rejects(
			invoke('object', 'head', {}, { parameters: { operation, objectKey: '/' } }),
			/根路径/,
		);
	}
	assert.equal(spy.mock.callCount(), 0);
});

test('请求失败不泄露响应，继续执行保留输入索引和后续结果', async (t) => {
	const spy = t.mock.method(OSS.prototype, 'request', async (req) => {
		if (req.object === 'a')
			throw Object.assign(new Error('sensitive'), { status: 403, code: 'AccessDenied' });
		return response('head', req);
	});
	const [out] = await invoke(
		'object',
		'head',
		{},
		{ keepGoing: true, items: [{ name: 'a' }, { name: '/' }, { name: 'b' }] },
	);
	assert.equal(spy.mock.callCount(), 2);
	assert.deepEqual(
		out.map((x) => x.pairedItem.item),
		[0, 1, 2],
	);
	assert.match(out[0].json.error, /403 AccessDenied/);
	assert.ok(!JSON.stringify(out).includes('sensitive'));
	assert.equal(out[2].json.headers.etag, 'abc');
});

test('节点菜单只展示可执行的对应分类和确认字段', () => {
	const fields = node.description.properties;
	assert.equal(new Set(fields.map((f) => f.name)).size, fields.length);
	for (const g of groups) {
		const property = fields.find((f) => f.name === 'sdkMethod_' + g.id);
		assert.deepEqual(property.displayOptions.show.sdkCategory, [g.id]);
		assert.deepEqual(
			property.options.map((o) => o.value).sort(),
			g.methods.map((m) => m.name).sort(),
		);
		const confirm = fields.find((f) => f.name === 'sdkConfirm_' + g.id);
		const expected = g.methods
			.filter((m) => ['write', 'upload', 'sign'].includes(m.access))
			.map((m) => m.name);
		assert.deepEqual(confirm?.displayOptions.show[property.name] ?? [], expected);
	}
});
