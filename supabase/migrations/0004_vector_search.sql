-- pgvector similarity search function (used by backend service role)
create or replace function public.match_document_chunks(
  query_embedding vector(1536),
  match_document_id uuid,
  match_count int default 8
) returns table (
  id uuid, document_id uuid, page_number int, content text, similarity float
) language sql stable as $$
  select c.id, c.document_id, c.page_number, c.content,
         1 - (c.embedding <=> query_embedding) as similarity
  from public.document_chunks c
  where c.document_id = match_document_id and c.embedding is not null
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

-- keyword fallback when embeddings aren't available
create or replace function public.search_document_chunks(
  match_document_id uuid,
  query_text text,
  match_count int default 8
) returns table (
  id uuid, document_id uuid, page_number int, content text, similarity float
) language sql stable as $$
  select c.id, c.document_id, c.page_number, c.content,
         ts_rank(to_tsvector('simple', c.content), plainto_tsquery('simple', query_text)) as similarity
  from public.document_chunks c
  where c.document_id = match_document_id
    and to_tsvector('simple', c.content) @@ plainto_tsquery('simple', query_text)
  order by similarity desc
  limit match_count;
$$;
