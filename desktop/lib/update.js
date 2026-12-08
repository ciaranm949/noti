// Runs after the old app has exited. Keep the backup beside the installed
// bundle so both the move to the backup and a rollback stay on one volume.
export const macUpdateScript = `
parent=$1
bundle=$2
fresh=$3
folder=$4
trap 'rm -rf "$folder"' 0
while kill -0 "$parent" 2>/dev/null; do sleep 0.2; done

if backup=$(mktemp -d "$bundle.old.XXXXXX"); then
    saved="$backup/Noti.app"
    if mv "$bundle" "$saved"; then
        if mv "$fresh" "$bundle"; then
            rm -rf "$backup"
        else
            # A move from another volume can leave a partly copied bundle.
            rm -rf "$bundle" && mv "$saved" "$bundle" || exit 1
            rmdir "$backup"
        fi
    else
        rmdir "$backup"
    fi
fi
open "$bundle"
`;
