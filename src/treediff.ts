import { byDirname, byName, capitalizeFirst, dirname, withHash } from "./utils/path";
import { blobsByHash, blobsByName, blobRepresentsFile, Tree } from "./types";

export type TreeDiff = {
	added: Tree;
	modified: Tree;
	deleted: Tree;
	moved: Tree;
	renamed: Tree;
	linked: Tree;
};

function treeStats(tree: Tree) {
	//const hashes = blobsByHash(tree.filter(blobRepresentsFile));
	//const names = blobsByName(tree.filter(blobRepresentsFile));
	const hashes = blobsByHash(tree);
	const names = blobsByName(tree);
	const counts = Object.assign(
		{},
		...tree.map(blob => ({
			[blob.hash]: hashes.get(blob.hash)?.length ?? 0,
		}))
	);
	return { hashes, names, counts };
}

export function compareTrees(prevTree: Tree, currTree: Tree): TreeDiff {
	const old = treeStats(prevTree);
	const cur = treeStats(currTree);

	// Added == Neither name nor hash exists in old tree
	const added = currTree.filter(blob => !(old.hashes.has(blob.hash) || old.names.has(blob.name)));

	// Same name new hash == Name exists in old tree, content is different
	const modified = currTree.filter(
		blob => old.names.has(blob.name) && !old.hashes.has(blob.hash)
	);

	const moved = currTree.filter(
		blob =>
			old.hashes.has(blob.hash) &&
			old.counts[blob.hash] === cur.counts[blob.hash] &&
			!prevTree.filter(withHash(blob.hash)).map(byDirname).includes(dirname(blob.name))
	);

	const renamed = currTree.filter(
		blob =>
			old.hashes.has(blob.hash) &&
			old.counts[blob.hash] === cur.counts[blob.hash] &&
			prevTree.filter(withHash(blob.hash)).map(byDirname).includes(dirname(blob.name)) &&
			!prevTree.filter(withHash(blob.hash)).map(byName).includes(blob.name)
	);

	const linked = currTree.filter(
		blob =>
			blobRepresentsFile(blob) &&
			old.hashes.has(blob.hash) &&
			!old.names.has(blob.name) &&
			old.counts[blob.hash] < cur.counts[blob.hash]
	);

	const deleted = prevTree.filter(
		blob =>
			blobRepresentsFile(blob) &&
			!cur.names.has(blob.name) &&
			(cur.counts[blob.hash] ?? 0) === 0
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
		.map(([did, to]) => `${capitalizeFirst(did)} ${to.map(b => b.name).join(", ")}.`)
		.join(" ");
	return summary;
}
