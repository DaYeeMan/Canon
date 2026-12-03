-- Keep numeric unconstrained by a typmod so inputs are checked before any rounding.
alter table public.canon_episodes
  alter column rating type numeric using rating::numeric,
  add constraint canon_episodes_rating_scale_check check (scale(rating) <= 1);
-- The existing rating BETWEEN 1 AND 10 check is retained by PostgreSQL and
-- excludes values outside the range, including numeric NaN and infinities.
