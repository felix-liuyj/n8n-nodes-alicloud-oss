import type { INodeProperties } from 'n8n-workflow';

type Access = 'read' | 'write' | 'upload' | 'download' | 'sign';

export interface Method {
	name: string;
	access: Access;
	fields: string[];
}

function method(name: string, access: Access, fields = ''): Method {
	return { name, access, fields: fields ? fields.split(' ') : [] };
}

const read = (name: string, fields = '') => method(name, 'read', fields);
const write = (name: string, fields: string) => method(name, 'write', fields);
const upload = (name: string, fields: string) => method(name, 'upload', fields);

// 同一份清单驱动参数展示和执行校验。SDK 升级不会自动开放新方法。
export const groups = [
	{
		id: 'object',
		label: 'Object',
		methods: [
			...['list', 'listV2', 'listObjectVersions', 'getBucketVersions'].map((name) =>
				read(name, 'query?'),
			),
			...['head', 'getObjectMeta', 'getObjectTagging', 'getACL', 'getSymlink'].map((name) =>
				read(name, 'name options?'),
			),
			read('getAsyncFetch', 'taskId'),
			write('postAsyncFetch', 'name url'),
			write('copy', 'name sourceName options?'),
			write('putSymlink', 'name targetName options?'),
			write('putMeta', 'name meta'),
			write('putObjectTagging', 'name tags options?'),
			write('deleteObjectTagging', 'name options?'),
			write('restore', 'name options?'),
			write('delete', 'name options?'),
			write('deleteMulti', 'names'),
		],
	},
	{
		id: 'transfer',
		label: 'File Transfer',
		methods: [
			method('get', 'download', 'name options?'),
			method('getStream', 'download', 'name options?'),
			upload('put', 'name options?'),
			upload('append', 'name options?'),
			upload('putStream', 'name options?'),
		],
	},
	{
		id: 'multipart',
		label: 'Multipart',
		methods: [
			read('listUploads', 'query?'),
			read('listParts', 'name uploadId query?'),
			upload('multipartUpload', 'name options?'),
			upload('uploadPart', 'name uploadId partNo start? end?'),
			write('initMultipartUpload', 'name options?'),
			write('abortMultipartUpload', 'name uploadId'),
			write('completeMultipartUpload', 'name uploadId parts'),
			write('multipartUploadCopy', 'name sourceName options?'),
			write('uploadPartCopy', 'name uploadId partNo sourceName range? options?'),
		],
	},
	{
		id: 'url',
		label: 'Object URL',
		methods: [
			read('generateObjectUrl', 'name'),
			read('getObjectUrl', 'name'),
			...['signatureUrlV4', 'signatureUrl', 'asyncSignatureUrl'].map((name) =>
				method(name, 'sign', 'name expires?'),
			),
		],
	},
	{
		id: 'media',
		label: 'Image & Live Channel',
		methods: [
			write('processObjectSave', 'sourceName targetName process'),
			read('listChannels', 'query?'),
			...['getChannel', 'getChannelStatus', 'getChannelHistory'].map((name) => read(name, 'id')),
			write('createVod', 'id name startTime endTime'),
		],
	},
	{
		id: 'bucket',
		label: 'Bucket (Read Only)',
		methods: [
			read('listBuckets', 'query?'),
			...[
				'getBucket',
				'getBucketInfo',
				'getBucketStat',
				'getBucketLocation',
				'getBucketACL',
				'getBucketLogging',
				'getBucketCORS',
				'getBucketReferer',
				'getBucketRequestPayment',
				'getBucketEncryption',
				'getBucketTags',
				'getBucketWebsite',
				'getBucketLifecycle',
				'getBucketPolicy',
				'getBucketVersioning',
				'getBucketWorm',
			].map((name) => read(name)),
			read('getBucketInventory', 'inventoryId'),
			read('listBucketInventory', 'continuationToken?'),
		],
	},
];

export const sdkProperties: INodeProperties[] = [
	{
		displayName: 'SDK Category',
		name: 'sdkCategory',
		type: 'options',
		noDataExpression: true,
		options: groups.map((g) => ({ name: g.label, value: g.id })),
		default: '',
		required: true,
		displayOptions: { show: { operation: ['sdk'] } },
	},
];

for (const { id, methods } of groups) {
	const field = 'sdkMethod_' + id;
	const show = { operation: ['sdk'], sdkCategory: [id] };
	sdkProperties.push({
		displayName: 'SDK Method',
		name: field,
		type: 'options',
		noDataExpression: true,
		options: methods
			.map(({ name, fields }) => ({
				name,
				value: name,
				description: fields.length ? 'JSON: ' + fields.join(', ') : 'Uses the configured bucket',
			}))
			.sort((a, b) => a.name.localeCompare(b.name)),
		default: '',
		required: true,
		displayOptions: { show },
	});
	const specific = (access: Access[]) =>
		methods.filter((m) => access.includes(m.access)).map((m) => m.name);
	for (const direction of ['upload', 'download'] as const) {
		const allowed = specific([direction]);
		if (allowed.length)
			sdkProperties.push({
				displayName: direction === 'upload' ? 'Input Binary Field' : 'Output Binary Field',
				name: 'sdkBinary_' + id + '_' + direction,
				type: 'string',
				default: 'data',
				required: true,
				displayOptions: { show: { ...show, [field]: allowed } },
			});
	}
	const confirm = specific(['write', 'upload', 'sign']);
	if (confirm.length)
		sdkProperties.push({
			displayName: id === 'url' ? 'Confirm Signed Link' : 'Confirm Write',
			name: 'sdkConfirm_' + id,
			type: 'string',
			noDataExpression: true,
			default: '',
			required: true,
			placeholder: 'Type the exact SDK method name',
			description:
				id === 'url'
					? 'The signed GET URL grants temporary read access and may be saved in execution history'
					: 'Type the selected method name to allow this action for every input item',
			displayOptions: { show: { ...show, [field]: confirm } },
		});
}
sdkProperties.push({
	displayName: 'Arguments (JSON)',
	name: 'sdkArguments',
	type: 'json',
	default: '{}',
	description:
		'Enter a JSON object using the fields listed under SDK Method. Fields ending in ? are optional.',
	displayOptions: { show: { operation: ['sdk'] } },
});
