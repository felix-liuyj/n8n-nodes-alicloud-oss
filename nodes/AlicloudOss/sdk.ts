import type OSS from 'ali-oss-v6';
import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { Readable } from 'node:stream';
import { ArgumentError, argumentsFor } from './sdkArguments';
import { groups, type Method } from './sdkMethods';

type Params = Record<string, unknown>;

function positions(category: string, method: string, a: Params, bucket: string, bytes: Buffer) {
	const { name, sourceName, targetName, uploadId, partNo, options = {}, query = {} } = a;
	const source = { sourceKey: sourceName, sourceBucketName: bucket };
	if (category === 'bucket') {
		if (method === 'listBuckets') return [query, {}];
		if (method === 'getBucket') return [];
		if (method === 'getBucketInventory') return [bucket, a.inventoryId];
		if (method === 'listBucketInventory')
			return [bucket, { continuationToken: a.continuationToken }];
		return [bucket];
	}
	switch (method) {
		case 'list':
		case 'listV2':
		case 'listUploads':
		case 'listObjectVersions':
		case 'getBucketVersions':
		case 'listChannels':
			return [query, {}];
		case 'getChannel':
		case 'getChannelHistory':
		case 'getChannelStatus':
			return [a.id, {}];
		case 'createVod':
			if (Number(a.startTime) >= Number(a.endTime))
				throw new ArgumentError('结束时间应晚于开始时间');
			return [a.id, name, { startTime: a.startTime, endTime: a.endTime }];
		case 'getAsyncFetch':
			return [a.taskId];
		case 'postAsyncFetch':
			return [name, a.url, { ignoreSameKey: true }];
		case 'processObjectSave':
			return [sourceName, targetName, a.process, bucket];
		case 'copy':
			return [name, sourceName, bucket, options];
		case 'putSymlink':
			return [name, targetName, options];
		case 'putMeta':
			return [name, a.meta];
		case 'putObjectTagging':
			return [name, a.tags, options];
		case 'deleteMulti':
			return [a.names, { quiet: false }];
		case 'get':
			return [name, undefined, options];
		case 'append':
		case 'put':
		case 'multipartUpload':
			return [name, bytes, options];
		case 'putStream':
			return [name, Readable.from(bytes), Object.assign({ contentLength: bytes.length }, options)];
		case 'uploadPart': {
			const start = Number(a.start ?? 0);
			const end = Number(a.end ?? bytes.length);
			if (end <= start || end > bytes.length) throw new ArgumentError('分片范围必须位于输入文件内');
			return [name, uploadId, partNo, bytes, start, end, {}];
		}
		case 'listParts':
			return [name, uploadId, query, {}];
		case 'abortMultipartUpload':
			return [name, uploadId];
		case 'completeMultipartUpload':
			return [name, uploadId, a.parts, {}];
		case 'uploadPartCopy':
			return [name, uploadId, partNo, a.range, source, options];
		case 'multipartUploadCopy':
			return [name, source, options];
		case 'getObjectUrl':
		case 'generateObjectUrl':
			return [name];
		case 'signatureUrlV4':
			return ['GET', a.expires ?? 300, {}, name];
		case 'signatureUrl':
		case 'asyncSignatureUrl':
			return [name, { method: 'GET', expires: a.expires ?? 300 }];
		default:
			return [name, options];
	}
}

function select(ctx: IExecuteFunctions, index: number) {
	const param = (key: string) => ctx.getNodeParameter(key, index);
	const category = param('sdkCategory');
	const group = groups.find((g) => g.id === category);
	if (!group) throw new ArgumentError('请选择可用的 SDK 分类');
	const selected = param('sdkMethod_' + group.id);
	const method = group.methods.find((m) => m.name === selected);
	if (!method) throw new ArgumentError('当前分类未开放该方法');
	const { name, access } = method;
	const confirm = 'sdkConfirm_' + group.id;
	if (
		access !== 'read' &&
		access !== 'download' &&
		(ctx.getNode().parameters[confirm] !== name || param(confirm) !== name)
	) {
		throw new ArgumentError('请在确认框中输入所选方法名 ' + name);
	}
	let binary = '';
	if (access === 'upload' || access === 'download') {
		const field = param('sdkBinary_' + group.id + '_' + access);
		if (
			typeof field !== 'string' ||
			!field.trim() ||
			['__proto__', 'constructor', 'prototype'].includes(field)
		) {
			throw new ArgumentError('请指定有效的二进制字段名');
		}
		binary = field;
	}
	const args = argumentsFor(method, param('sdkArguments'));
	return { category: group.id, method, args, binary };
}

function sdkError(error: unknown, method: Method) {
	if (error instanceof ArgumentError) return error;
	const { status, code } = (error ?? {}) as { status?: number; code?: string };
	const detail = [
		Number.isInteger(status) ? status : '',
		typeof code === 'string' && /^[A-Za-z0-9_]{1,50}$/.test(code) ? code : '',
	]
		.filter(Boolean)
		.join(' ');
	const hint =
		method.access === 'write' || method.access === 'upload'
			? '请先核对 OSS 中的对象状态，再决定是否重试'
			: '请检查参数、对象及凭据权限';
	return new Error([method.name, detail, hint].filter(Boolean).join(' '));
}

// 不把 SDK 的请求、授权头、底层响应和流写入工作流 JSON。
async function output(
	ctx: IExecuteFunctions,
	index: number,
	method: Method,
	value: unknown,
	args: Params,
	binary: string,
) {
	const data = (typeof value === 'object' && value !== null ? value : { value }) as Params;
	const { res, stream, content, ...result } = data;
	if (method.name === 'getAsyncFetch') {
		// 任务详情可能包含签名源地址及回调配置。
		const { object, taskId, state } = (result.taskInfo ?? {}) as Params;
		result.taskInfo = { object, taskId, state };
	}
	if (method.name === 'deleteMulti') {
		const deleted = Array.isArray(result.deleted) ? result.deleted : [];
		const keys = new Set(deleted.map((entry) => entry.Key));
		result.unconfirmed = (args.names as string[]).filter((key) => !keys.has(key));
	}
	const response = res as { status?: number; headers?: Record<string, string> } | undefined;
	const headers = response?.headers ?? {};
	const json: IDataObject = { method: method.name, result: result as IDataObject };
	if (response?.status) json.statusCode = response.status;
	if (headers['x-oss-request-id']) json.requestId = headers['x-oss-request-id'];
	if (['head', 'getObjectMeta', 'get', 'getStream'].includes(method.name)) {
		json.headers = Object.fromEntries(
			Object.entries(headers).filter(([key]) =>
				/^(etag|last-modified|content-type|content-length|content-range|x-oss-version-id|x-oss-storage-class)$/i.test(
					key,
				),
			),
		);
	}
	const item: INodeExecutionData = { json, pairedItem: { item: index } };
	if (method.access === 'download') {
		const file = content ?? stream;
		if (!Buffer.isBuffer(file) && !(file instanceof Readable))
			throw new ArgumentError('OSS 未返回可读取的文件');
		item.binary = {
			[binary]: await ctx.helpers.prepareBinaryData(
				file,
				String(args.name),
				headers['content-type'],
			),
		};
	}
	return item;
}

export async function callSdk(ctx: IExecuteFunctions, index: number, client: OSS, bucket: string) {
	const { category, method, args, binary } = select(ctx, index);
	try {
		let bytes = Buffer.alloc(0) as Buffer;
		if (method.access === 'upload') {
			ctx.helpers.assertBinaryData(index, binary);
			bytes = await ctx.helpers.getBinaryDataBuffer(index, binary);
			if (!Buffer.isBuffer(bytes)) throw new ArgumentError('请检查输入文件');
		}
		const params = positions(category, method.name, args, bucket, bytes);
		// 仅从静态清单取方法名，不把用户传入的路径、请求配置或方法名直接交给 SDK。
		const invoke = (client as unknown as Record<string, (...p: unknown[]) => unknown>)[method.name];
		const value = await invoke.apply(client, params);
		return await output(ctx, index, method, value, args, binary);
	} catch (error) {
		throw sdkError(error, method);
	}
}
