// User-scoped post hooks for the /me dashboard. These mirror useAdminPosts
// but filter every read and write to the currently signed-in user. The
// heavy lifting (insert/update/delete) reuses createPost/updatePost/deletePost
// from useAdminPosts so we don't duplicate the author_snapshot logic — RLS on
// the server guarantees a signed-in non-admin can only touch their own rows.

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { AdminPostListItem } from './useAdminPosts';

export interface MyPostListItem extends AdminPostListItem {
  hero_image: string | null;
  location: string | null;
  weather_note: string | null;
  moderation_hidden: boolean;
  /** Missing until the migration 20261223_blog_first_post_review.sql has run; then every post is approved. */
  review_state?: 'approved' | 'pending' | 'rejected';
}

export type MyPostState = 'draft' | 'pending' | 'rejected' | 'hidden' | 'published';

/** What the writer should be told about the post. `hidden` = three readers reported it. */
export function myPostState(p: Pick<MyPostListItem, 'status' | 'moderation_hidden' | 'review_state'>): MyPostState {
  if (p.status !== 'published') return 'draft';
  if (p.review_state === 'pending' || p.review_state === 'rejected') return p.review_state;
  return p.moderation_hidden ? 'hidden' : 'published';
}

interface UseMyPostsResult {
  posts: MyPostListItem[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * List every post the signed-in user owns (drafts + published), newest
 * edit first. Returns an empty list if `userId` is falsy.
 */
export function useMyPosts(userId: string | undefined): UseMyPostsResult {
  const [posts, setPosts] = useState<MyPostListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) {
      setPosts([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: err } = await supabase
      .from('blog_posts')
      // '*' and not a column list: naming review_state would fail until the migration has run.
      .select('*')
      .eq('author_id', userId)
      .order('updated_at', { ascending: false });

    if (err) {
      setError(err.message);
      setPosts([]);
    } else {
      setPosts((data as MyPostListItem[]) ?? []);
    }
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  return { posts, loading, error, refresh: load };
}
