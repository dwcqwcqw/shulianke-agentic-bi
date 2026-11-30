const mb = 1024 * 1024;
export const attachmentLimit = 10;
export const totalAttachmentBytes = 100 * mb;
export const attachmentChunkBytes = 8 * mb;
export const attachmentTypes = ['.xlsx', '.csv', '.tsv', '.json', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp'];
export const attachmentSizeLimit = type => ['.xlsx', '.csv', '.tsv'].includes(type) ? 50 * mb : 20 * mb;
export const attachmentHelp = '每轮最多 10 个，合计 100 MB。单个表格 50 MB，图片及其他文件 20 MB。';
