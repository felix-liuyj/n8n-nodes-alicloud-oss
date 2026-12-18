import type { Method } from './sdkMethods';

export class ArgumentError extends Error {}

type Fields = Record<string, unknown>;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new ArgumentError(message);
}

function record(value: unknown): Fields {
	check(
		value &&
			typeof value === 'object' &&
			!Array.isArray(value) &&
			[Object.prototype, null].includes(Object.getPrototypeOf(value)),
		'请填写 JSON 对象',
	);
	return { ...value } as Fields;
}

function only(data: Fields, keys: string[]) {
	check(
		Object.keys(data).every((k) => keys.includes(k)),
		'参数不受支持，请核对所选方法的字段',
	);
}

function text(value: unknown, field: string): string {
	check(
		typeof value === 'string' && value.trim() && !/[\x00-\x1f\x7f]/.test(value),
		field + ' 需要非空文本',
	);
	return value;
}

// 空键或经 URL 规范化后变成根路径的键可能把对象请求变成 Bucket 请求。
export function objectKey(value: unknown): string {
	const key = text(value, 'Object Key');
	check(
		!/^[\\/]/.test(key) && !key.split(/[\\/]/).some((part) => /^(?:\.|%2e){1,2}$/i.test(part)),
		'请填写 Bucket 内的完整对象键，不能使用根路径或相对路径',
	);
	return key;
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): number {
	check(
		typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
		'整数参数超出允许范围',
	);
	return value;
}

function dictionary(value: unknown, metadata = false) {
	const data = record(value);
	for (const [key, item] of Object.entries(data)) {
		check(
			!['__proto__', 'constructor', 'prototype'].includes(key) &&
				(!metadata || /^[a-zA-Z0-9_-]+$/.test(key)),
			'请检查元数据或标签名称',
		);
		text(key, 'Key');
		text(item, metadata ? '元数据值' : '标签值');
	}
	return data;
}

function processRule(value: unknown) {
	const rule = text(value, 'process');
	check(
		!/[|%&?#]/.test(rule) && /^(image\/|style\/|video\/snapshot,)/.test(rule),
		'请使用图片处理、样式或视频截帧规则，不能附加另存指令',
	);
	return rule;
}

function queryFor(method: string, value: unknown) {
	const query = record(value);
	const keys: Record<string, string> = {
		list: 'prefix delimiter marker max-keys encoding-type',
		listV2:
			'prefix delimiter max-keys start-after continuation-token continuationToken fetch-owner encoding-type',
		listUploads: 'prefix delimiter key-marker upload-id-marker max-uploads encoding-type',
		listParts: 'max-parts part-number-marker encoding-type',
		listChannels: 'prefix marker max-keys',
		listBuckets: 'prefix marker max-keys',
	};
	only(
		query,
		(keys[method] ?? 'prefix delimiter keyMarker maxKeys versionIdMarker encodingType').split(' '),
	);
	for (const [k, v] of Object.entries(query)) {
		if (/^max/.test(k)) integer(v, 1, 1000);
		else if (k === 'part-number-marker') integer(v, 0, 10000);
		else if (k === 'fetch-owner') check(typeof v === 'boolean', 'fetch-owner 需要布尔值');
		else check(typeof v === 'string', '查询字段需要文本');
	}
	return query;
}

function optionsFor(method: string, value: unknown) {
	const options = record(value);
	const allowed: Record<string, string> = {
		get: 'versionId process range',
		getStream: 'process range',
		put: 'mime meta',
		putStream: 'mime meta',
		append: 'position mime meta',
		copy: 'versionId meta',
		putSymlink: 'meta',
		restore: 'versionId type Days JobParameters',
		multipartUpload: 'partSize parallel mime meta',
		initMultipartUpload: 'mime meta',
		multipartUploadCopy: 'versionId partSize parallel',
		uploadPartCopy: 'versionId',
	};
	only(options, (allowed[method] ?? 'versionId').split(' '));
	for (const [k, v] of Object.entries(options)) {
		if (k === 'meta') options.meta = dictionary(v, true);
		else if (k === 'process') processRule(v);
		else if (k === 'position') integer(v, 0);
		else if (k === 'Days') integer(v, 1);
		else if (k === 'type')
			check(['Archive', 'ColdArchive', 'DeepColdArchive'].includes(text(v, k)), '请检查归档类型');
		else if (k === 'JobParameters')
			check(['Expedited', 'Standard', 'Bulk'].includes(text(v, k)), '请检查解冻优先级');
		else if (k === 'partSize') integer(v, 102400);
		else if (k === 'parallel') integer(v, 1, 16);
		else if (k === 'range') {
			check(/^bytes=(?:\d+-\d*|-\d+)$/.test(text(v, k)), 'range 示例为 bytes=0-1023');
			options.headers = { Range: v };
			delete options.range;
		} else text(v, k);
	}
	return options;
}

function completedParts(value: unknown) {
	check(
		Array.isArray(value) && value.length > 0 && value.length <= 10000,
		'请提供已完成的分片列表',
	);
	const seen = new Set<number>();
	return value.map((entry) => {
		const part = record(entry);
		only(part, ['number', 'etag']);
		const number = integer(part.number, 1, 10000);
		const etag = text(part.etag, 'etag');
		check(!seen.has(number) && !/[<>&]/.test(etag), '分片编号重复或 ETag 无效');
		seen.add(number);
		return { number, etag };
	});
}

function fetchSource(value: unknown) {
	const raw = text(value, 'url');
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new ArgumentError('请提供有效的 HTTPS 来源地址');
	}
	check(
		url.protocol === 'https:' &&
			!url.username &&
			!url.password &&
			!url.port &&
			/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) &&
			!/\.(local|internal|localhost)$/i.test(url.hostname),
		'抓取来源需要使用不含凭据的 HTTPS 域名',
	);
	// 该 SDK 版本直接拼接 XML 文本。
	return url.href.replace(/&/g, '&amp;');
}

function parse(value: unknown) {
	if (typeof value !== 'string') return record(value);
	try {
		return record(JSON.parse(value));
	} catch {
		throw new ArgumentError('Arguments 需要有效的 JSON 对象');
	}
}

export function argumentsFor(method: Method, value: unknown) {
	const data = parse(value);
	only(
		data,
		method.fields.map((key) => key.replace(/\?$/, '')),
	);
	const args: Fields = {};
	for (const field of method.fields) {
		const key = field.replace(/\?$/, '');
		const item = Object.prototype.hasOwnProperty.call(data, key) ? data[key] : undefined;
		if (field.endsWith('?') && item === undefined) continue;
		check(item !== undefined, 'Arguments 缺少必填字段 ' + key);
		if (key === 'options') args.options = optionsFor(method.name, item);
		else if (key === 'query') args.query = queryFor(method.name, item);
		else if (key === 'url') args.url = fetchSource(item);
		else if (['name', 'sourceName', 'targetName', 'id'].includes(key)) args[key] = objectKey(item);
		else if (key === 'names') {
			check(Array.isArray(item) && item.length && item.length <= 1000, '请指定 1 到 1000 个对象键');
			args.names = item.map((name) => objectKey(name));
		} else if (key === 'parts') args.parts = completedParts(item);
		else if (key === 'partNo') args.partNo = integer(item, 1, 10000);
		else if (key === 'expires') args.expires = integer(item, 1, 3600);
		else if (['start', 'end', 'startTime', 'endTime'].includes(key)) args[key] = integer(item, 0);
		else if (key === 'tags' || key === 'meta') args[key] = dictionary(item, key === 'meta');
		else if (key === 'process') args.process = processRule(item);
		else if (key === 'range') {
			check(/^\d+-\d+$/.test(text(item, key)), '分片复制范围示例为 0-102399');
			args.range = item;
		} else args[key] = text(item, key);
	}
	return args;
}
