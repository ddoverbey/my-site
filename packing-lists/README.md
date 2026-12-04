# Packing Lists cloud sync

Packing Lists uses the same Supabase email/password accounts as the other site
tools. Run [supabase-sync.sql](supabase-sync.sql) in the site's Supabase project
before enabling the feature. The table has row-level security, and writes use a
version-checked function; the browser configuration contains only the public
anonymous key, not a service-role key.

Lists stay on the device when signed out. Sign in to sync automatically: edits
are sent shortly after they happen, and the app checks for other devices'
changes every few seconds while open. If offline or a sync fails, local changes
remain available and the app retries when connectivity returns. A status line
reports sync errors. Theme and other device UI settings are not synced.

On the first sign-in on a device, untouched examples are replaced by the cloud
collection. If the device has changed lists and the account already has a
collection, choose which version to keep. After that, independent edits merge
automatically; incompatible edits prompt for a version. Download a JSON backup
before resolving a conflict if both versions are important. Conflict choices
replace the entire collection. Signing out leaves the local collection on the
device, so sign out only on a device you trust.

The app cannot update while closed. It reconciles when reopened, and local-time
departure resets are applied as part of normal list handling. JSON backups are
independent of sign-in and can be used to transfer or restore lists manually.

To add several items, type in a section's item field and press Enter after each
one; use Shift+Enter for a line break. Tap Add if using an on-screen keyboard.
Click an item or section name to edit it in place, or use its edit button for
the other settings. Priority flags open a priority selector except in the
Absolutely Necessary section, where priority is locked to P1. Finish adding a
draft item before closing the page or switching devices; cloud sync waits for
unfinished drafts and inline edits.
