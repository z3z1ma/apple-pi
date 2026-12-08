export const isImage = (path: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
export const isHtml = (path: string) => /\.html$/i.test(path);
export const short = (revision: string) => revision.slice(7, 15);
export const fileName = (path: string) => path.split("/").pop()!;
