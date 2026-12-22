use super::{Asset, File, Read, Seek, SeekFrom, io};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, LazyLock};

const LIMIT: u64 = 4 * 1024 * 1024;
type Slot = Arc<Mutex<Option<Arc<[u8]>>>>;

#[derive(Default)]
struct Cache {
    entries: VecDeque<(&'static Asset, Slot)>,
    reserved: u64,
    hits: u64,
    misses: u64,
}

impl Cache {
    fn reserve(&mut self, asset: &'static Asset) -> Slot {
        let slot = if let Some(i) = self.entries.iter().position(|(a, _)| a.name == asset.name) {
            self.hits += 1;
            self.entries.remove(i).unwrap().1
        } else {
            self.misses += 1;
            self.reserved += asset.size;
            while self.reserved > LIMIT {
                let (old, _) = self.entries.pop_front().unwrap();
                self.reserved -= old.size;
            }
            Slot::default()
        };
        self.entries.push_back((asset, slot.clone()));
        slot
    }
}

static CACHE: LazyLock<Mutex<Cache>> = LazyLock::new(Default::default);

pub fn read(asset: &'static Asset, file: &mut File, base: u64) -> io::Result<Arc<[u8]>> {
    let slot = CACHE.lock().unwrap().reserve(asset);
    // Only requests for the same asset wait for disk I/O. Failed reads can retry.
    let mut entry = slot.lock().unwrap();
    if let Some(bytes) = entry.as_ref() {
        return Ok(bytes.clone());
    }
    file.seek(SeekFrom::Start(base + asset.start))?;
    let mut bytes = vec![0; asset.size as usize];
    file.read_exact(&mut bytes)?;
    Ok(entry.insert(bytes.into()).clone())
}

pub fn stats() -> String {
    let cache = CACHE.lock().unwrap();
    format!(r#"{{"reserved":{},"limit":{},"entries":{},"hits":{},"misses":{}}}"#,
        cache.reserved, LIMIT, cache.entries.len(), cache.hits, cache.misses)
}

#[test]
fn shared_reads_survive_eviction() {
    static A: Asset = Asset { name: "a", size: LIMIT / 2, start: 0, etag: "" };
    static B: Asset = Asset { name: "b", ..A };
    static C: Asset = Asset { name: "c", ..A };
    let mut cache = Cache::default();
    let first = cache.reserve(&A);
    let second = cache.reserve(&B);
    assert!(Arc::ptr_eq(&first, &cache.reserve(&A)));
    cache.reserve(&C);
    assert_eq!(cache.reserved, LIMIT);
    assert_eq!(cache.entries.front().unwrap().0.name, "a");
    assert_eq!(Arc::strong_count(&second), 1);
}
