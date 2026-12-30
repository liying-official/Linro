-- API edits advance version themselves. Direct rule maintenance must also
-- invalidate older editors, without invalidating a link on each quota use.
DROP TRIGGER links_rule_revision;
CREATE TRIGGER links_rule_revision AFTER UPDATE OF version ON links
WHEN NEW.version > OLD.version
BEGIN
 UPDATE links SET rule_revision=OLD.rule_revision+1 WHERE id=NEW.id;
END;

-- The version update fires links_rule_revision once, just like an API edit.
CREATE TRIGGER links_maintenance_version AFTER UPDATE OF
 domain_id,slug,target_url,title,description,redirect_code,query_mode,enabled,
 expires_at,cache_ttl,created_by,version,geo_rules,password_hash,max_redirects,
 response_mode,text_content,block_vpn,kv_cache_ttl ON links
WHEN NEW.version <= OLD.version
BEGIN
 UPDATE links SET version=OLD.version+1 WHERE id=NEW.id;
END;
