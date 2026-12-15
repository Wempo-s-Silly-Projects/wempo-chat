-- 0101: thread tags removal (owner's call, 2026-12-15: "Nuke tags"). The
-- /tags index, /tag/<slug> pages, the thread chips and picker, the desk's tag
-- manager and every /api/tags route are gone from the code in the same
-- change, so nothing reads or writes these tables any more. thread_tags goes
-- first: it references forum_tags.
DROP INDEX IF EXISTS thread_tags_tag_idx;
DROP TABLE IF EXISTS thread_tags;
DROP INDEX IF EXISTS forum_tags_creator_idx;
DROP TABLE IF EXISTS forum_tags;
