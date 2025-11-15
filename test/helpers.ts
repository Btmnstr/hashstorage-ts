import { Operations, MemoryFSOperations } from '../src/filesystem';
import { Blob, Tree } from '../src/types';
import { ObjectStorage } from '../src/filestorage';

type CallCount<Type> = {
    [Property in keyof Type]?: number;
};

export function data(s: string): Buffer {
    return Buffer.from(s);
}

export const NOOPS: Operations = {
    mkdir: async (p) => {},
    listFiles: async (p) => [],
    readBuffer: async (p, pos, l) => Buffer.from(''),
    writeBuffer: async (p, d, t) => {},
    composeAccessURL: (s) => Promise.resolve(s),
};

export async function makeTree(storage: ObjectStorage, noofFiles: number = 3): Promise<Tree> {
    let tempTree: Blob[] = [];
    for (let i = 0; i < noofFiles; i++)
        tempTree.push(await storage.addFile('file' + i, data('data' + i), 'text/plain'));
    return tempTree;
}

export class MockOperations extends MemoryFSOperations {
    dirsCreated: string[] = [];
    filesRead: string[] = [];
    calls: CallCount<Operations> = {};

    constructor() {
        super();
        Object.keys(this.calls).forEach((key) => (this.calls[key] = 0));
    }

    increment(func: keyof Operations) {
        this.calls[func] = (this.calls[func] ?? 0) + 1;
    }

    async mkdir(p: string) {
        this.increment('mkdir');
        this.dirsCreated.push(p);
    }
    async listFiles(p: string) {
        this.increment('listFiles');
        return super.listFiles(p);
    }
    async readBuffer(p: string) {
        this.increment('readBuffer');
        return super.readBuffer(p);
    }
    async writeBuffer(p: string, d: Buffer, t: string) {
        this.increment('writeBuffer');
        super.writeBuffer(p, d, t);
    }
    async composeAccessURL(s: string) {
        this.increment('composeAccessURL');
        return super.composeAccessURL(s);
    }
}
