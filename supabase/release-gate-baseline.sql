-- Read-only G1 release baseline for the BrewMapKR production database.
-- Re-run before and after G1 changes. This query does not mutate data or schema.

select jsonb_build_object(
  'active_cafe_stats', (
    select to_jsonb(stats)
    from (
      select
        count(*)::int as active_cafes,
        round(avg(tag_count)::numeric, 2) as avg_tags,
        count(*) filter (where tag_count = 0)::int as zero_tag_cafes,
        count(*) filter (where tag_count >= 3)::int as cafes_with_3plus_tags
      from (
        select c.id, count(cc.capability_id)::int as tag_count
        from public.cafes c
        left join public.cafe_capabilities cc on cc.cafe_id = c.id
        where c.status = 'active'
        group by c.id
      ) per_cafe
    ) stats
  ),
  'core_counts', jsonb_build_object(
    'users', (select count(*)::int from public.users),
    'saved_cafes', (select count(*)::int from public.saved_cafes),
    'reports', (select count(*)::int from public.reports),
    'admin_logs', (select count(*)::int from public.admin_logs)
  ),
  'required_table_presence', (
    select jsonb_object_agg(required.name, tables.table_name is not null)
    from (values
      ('site_pages'),
      ('content_blocks'),
      ('content_revisions')
    ) required(name)
    left join information_schema.tables tables
      on tables.table_schema = 'public'
      and tables.table_name = required.name
  ),
  'seed_probe', (
    select jsonb_object_agg(probe.name, exists (
      select 1
      from public.cafes cafes
      where cafes.name = probe.name
    ))
    from (values
      ('커피프론트'),
      ('빠흐커피오피스')
    ) probe(name)
  ),
  'duplicate_counts', jsonb_build_object(
    'name_groups', (
      select count(*)::int
      from (
        select name
        from public.cafes
        where status = 'active'
        group by name
        having count(*) > 1
      ) duplicates
    ),
    'address_groups', (
      select count(*)::int
      from (
        select address
        from public.cafes
        where status = 'active'
        group by address
        having count(*) > 1
      ) duplicates
    )
  ),
  'public_functions', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', procedures.proname,
      'arguments', pg_get_function_identity_arguments(procedures.oid),
      'security_definer', procedures.prosecdef,
      'settings', procedures.proconfig,
      'anon_execute', has_function_privilege('anon', procedures.oid, 'EXECUTE'),
      'authenticated_execute', has_function_privilege('authenticated', procedures.oid, 'EXECUTE'),
      'public_execute', has_function_privilege('public', procedures.oid, 'EXECUTE')
    ) order by procedures.proname), '[]'::jsonb)
    from pg_proc procedures
    join pg_namespace namespaces on namespaces.oid = procedures.pronamespace
    where namespaces.nspname = 'public'
  ),
  'public_table_rls', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'table', tables.relname,
      'rls_enabled', tables.relrowsecurity,
      'rls_forced', tables.relforcerowsecurity
    ) order by tables.relname), '[]'::jsonb)
    from pg_class tables
    join pg_namespace namespaces on namespaces.oid = tables.relnamespace
    where namespaces.nspname = 'public'
      and tables.relkind = 'r'
  )
) as release_baseline;
