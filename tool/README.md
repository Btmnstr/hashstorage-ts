# hs - HashStorage CLI

A git-like command-line interface for the hashstorage-ts package.

## Usage

```bash
npx tsx tool/hs.ts <command> [options]
```

## Commands

```
init [name]           Initialize a new repository
clone <src> [dest]    Clone a repository
add <path>...         Stage files for commit
rm <path>...          Remove files from index
status                Show repository status
checkout [commit]     Check out a commit
commit -m <message>   Create a commit
log [-n count]        Show commit history
reset                 Step back to previous commit
push                  Push to remote storage
pull                  Pull from remote storage
tag [commit] [name]   Create or list tags
ls [path]             List files
cat <path|hash>       Output file contents
```

## Configuration

Author and remote can be set via:
1. Command-line flags (`--author`, `--remote`)
2. Environment variables (`HS_AUTHOR`, `HS_REMOTE`)
3. Config file (`.hs/config.json`)

## Example

```bash
# Initialize and commit
npx tsx tool/hs.ts init myrepo --author me@example.com
npx tsx tool/hs.ts add file.txt
npx tsx tool/hs.ts commit -m "Initial commit"

# Remote operations
npx tsx tool/hs.ts push --remote /path/to/storage
npx tsx tool/hs.ts clone /path/to/storage/myrepo ./clone
```
