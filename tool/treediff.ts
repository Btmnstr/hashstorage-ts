import { byName, capitalizeFirst, unixDirname } from '../src/utils';
import { blobMapByHash, blobMapByName, isBlobFile, Tree } from '../src/types';

export type TreeDiff = {
    readonly added: Tree;
    readonly modified: Tree;
    readonly deleted: Tree;
    readonly moved: Tree;
    readonly renamed: Tree;
    readonly linked: Tree;
};

function treeStats(tree: Tree) {
    //const hashes = blobMapByHash(tree.filter(isBlobFile));
    //const names = blobMapByName(tree.filter(isBlobFile));
    const hashes = blobMapByHash(tree);
    const names = blobMapByName(tree);
    const counts = Object.assign(
        {},
        ...tree.map((blob) => ({
            [blob.hash]: hashes.get(blob.hash)?.length ?? 0,
        }))
    );
    return { hashes, names, counts } as const;
}

export function compareTrees(prevTree: Tree, currTree: Tree): TreeDiff {
    const old = treeStats(prevTree);
    const cur = treeStats(currTree);

    // Added == Neither name nor hash exists in old tree
    const added = currTree.filter(
        (blob) => !(old.hashes.has(blob.hash) || old.names.has(blob.name))
    );

    // Same name new hash == Name exists in old tree, content is different
    const modified = currTree.filter(
        (blob) => old.names.has(blob.name) && !old.hashes.has(blob.hash)
    );

    const moved = currTree.filter(
        (blob) =>
            old.hashes.has(blob.hash) &&
            old.counts[blob.hash] === cur.counts[blob.hash] &&
            !prevTree
                .filter((b) => b.hash === blob.hash)
                .map((b) => unixDirname(b.name))
                .includes(unixDirname(blob.name))
    );

    const renamed = currTree.filter(
        (blob) =>
            old.hashes.has(blob.hash) &&
            old.counts[blob.hash] === cur.counts[blob.hash] &&
            prevTree
                .filter((b) => b.hash === blob.hash)
                .map((b) => unixDirname(b.name))
                .includes(unixDirname(blob.name)) &&
            !prevTree
                .filter((b) => b.hash === blob.hash)
                .map(byName)
                .includes(blob.name)
    );

    const linked = currTree.filter(
        (blob) =>
            isBlobFile(blob) &&
            old.hashes.has(blob.hash) &&
            !old.names.has(blob.name) &&
            old.counts[blob.hash] < cur.counts[blob.hash]
    );

    const deleted = prevTree.filter(
        (blob) =>
            isBlobFile(blob) && !cur.names.has(blob.name) && (cur.counts[blob.hash] ?? 0) === 0
    );

    return {
        added,
        modified,
        deleted,
        moved,
        renamed,
        linked,
    };
}

export function commitMessage(prevTree: Tree, currTree: Tree) {
    const diff = Object.entries(compareTrees(prevTree, currTree)).filter(
        ([_did, to]) => to.length > 0
    );
    const summary = diff
        .map(([did, to]) => `${capitalizeFirst(did)} ${to.map((b) => b.name).join(', ')}.`)
        .join(' ');
    return summary;
}
