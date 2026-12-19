use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefBadge {
    pub name: String,
    /// "head" | "local" | "remote" | "tag" | "stash" | "worktree"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawCommit {
    pub oid: String,
    pub short_oid: String,
    pub parents: Vec<String>,
    pub author_name: String,
    pub author_email: String,
    pub author_time: i64,
    pub summary: String,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub from_lane: u16,
    pub to_lane: u16,
    pub color_idx: u8,
    /// "pass" | "to_parent" | "merge_in" | "branch_out"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphRow {
    pub oid: String,
    pub short_oid: String,
    pub parents: Vec<String>,
    pub lane: u16,
    pub color_idx: u8,
    pub edges: Vec<GraphEdge>,
    pub refs: Vec<RefBadge>,
    pub max_lanes: u16,
    pub author_name: String,
    pub author_email: String,
    pub author_time: i64,
    pub summary: String,
    pub is_merge: bool,
}

const PALETTE_SIZE: u8 = 8;

/// Stateful O(N) commit graph lane layout engine.
/// Produces smooth, deterministic lane indices and rail edges row by row.
#[derive(Default)]
pub struct GraphLayout {
    lanes: Vec<Option<(String, u8)>>,
    next_color: u8,
}

impl GraphLayout {
    pub fn new() -> Self {
        Self::default()
    }

    fn alloc_color(&mut self) -> u8 {
        let c = self.next_color % PALETTE_SIZE;
        self.next_color = self.next_color.wrapping_add(1);
        c
    }

    fn find_free_lane(&mut self) -> usize {
        if let Some(pos) = self.lanes.iter().position(|slot| slot.is_none()) {
            pos
        } else {
            self.lanes.push(None);
            self.lanes.len() - 1
        }
    }

    pub fn push_commit(
        &mut self,
        commit: RawCommit,
        refs_by_oid: &HashMap<String, Vec<RefBadge>>,
    ) -> GraphRow {
        let matching_lanes: Vec<usize> = self
            .lanes
            .iter()
            .enumerate()
            .filter_map(|(idx, slot)| {
                slot.as_ref()
                    .and_then(|(oid, _)| if oid == &commit.oid { Some(idx) } else { None })
            })
            .collect();

        let (commit_lane, commit_color) = if let Some(&first) = matching_lanes.first() {
            let color = self.lanes[first]
                .as_ref()
                .map(|(_, c)| *c)
                .unwrap_or_else(|| self.alloc_color());
            (first, color)
        } else {
            let free = self.find_free_lane();
            let color = self.alloc_color();
            (free, color)
        };

        let mut edges: Vec<GraphEdge> = Vec::new();
        let prev_len = self.lanes.len();

        // Pass-through rails (lanes continuing past this row untouched)
        for idx in 0..prev_len {
            if let Some((_, color)) = &self.lanes[idx] {
                if !matching_lanes.contains(&idx) {
                    edges.push(GraphEdge {
                        from_lane: idx as u16,
                        to_lane: idx as u16,
                        color_idx: *color,
                        kind: "pass".into(),
                    });
                }
            }
        }

        // Incoming edges converging into commit_lane from duplicate waiting lanes
        for &ml in &matching_lanes {
            if let Some((_, color)) = self.lanes[ml].take() {
                if ml == commit_lane {
                    edges.push(GraphEdge {
                        from_lane: ml as u16,
                        to_lane: commit_lane as u16,
                        color_idx: color,
                        kind: "branch_out".into(),
                    });
                } else {
                    edges.push(GraphEdge {
                        from_lane: ml as u16,
                        to_lane: commit_lane as u16,
                        color_idx: color,
                        kind: "branch_out".into(),
                    });
                }
            }
        }

        // Assign parent lanes
        for (p_idx, parent_oid) in commit.parents.iter().enumerate() {
            if let Some(existing_lane) = self.lanes.iter().position(|slot| {
                slot.as_ref().is_some_and(|(oid, _)| oid == parent_oid)
            }) {
                let target_color = self.lanes[existing_lane]
                    .as_ref()
                    .map(|(_, c)| *c)
                    .unwrap_or(commit_color);
                edges.push(GraphEdge {
                    from_lane: commit_lane as u16,
                    to_lane: existing_lane as u16,
                    color_idx: if p_idx == 0 {
                        commit_color
                    } else {
                        target_color
                    },
                    kind: "merge_in".into(),
                });
            } else if p_idx == 0 {
                self.lanes[commit_lane] = Some((parent_oid.clone(), commit_color));
                edges.push(GraphEdge {
                    from_lane: commit_lane as u16,
                    to_lane: commit_lane as u16,
                    color_idx: commit_color,
                    kind: "to_parent".into(),
                });
            } else {
                let new_lane = self.find_free_lane();
                let new_color = self.alloc_color();
                self.lanes[new_lane] = Some((parent_oid.clone(), new_color));
                edges.push(GraphEdge {
                    from_lane: commit_lane as u16,
                    to_lane: new_lane as u16,
                    color_idx: new_color,
                    kind: "merge_in".into(),
                });
            }
        }

        // Trim trailing empty slots to keep graph compact
        while self.lanes.last().is_some_and(|s| s.is_none()) {
            self.lanes.pop();
        }

        let max_lanes = self
            .lanes
            .len()
            .max(commit_lane + 1)
            .max(prev_len) as u16;

        let refs = refs_by_oid.get(&commit.oid).cloned().unwrap_or_default();
        let is_merge = commit.parents.len() > 1;

        GraphRow {
            oid: commit.oid,
            short_oid: commit.short_oid,
            parents: commit.parents,
            lane: commit_lane as u16,
            color_idx: commit_color,
            edges,
            refs,
            max_lanes,
            author_name: commit.author_name,
            author_email: commit.author_email,
            author_time: commit.author_time,
            summary: commit.summary,
            is_merge,
        }
    }

    pub fn layout_batch(
        commits: Vec<RawCommit>,
        refs_by_oid: &HashMap<String, Vec<RefBadge>>,
    ) -> Vec<GraphRow> {
        let mut engine = GraphLayout::new();
        commits
            .into_iter()
            .map(|c| engine.push_commit(c, refs_by_oid))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(oid: &str, parents: &[&str]) -> RawCommit {
        RawCommit {
            oid: oid.into(),
            short_oid: oid.chars().take(7).collect(),
            parents: parents.iter().map(|s| s.to_string()).collect(),
            author_name: "Test".into(),
            author_email: "t@example.com".into(),
            author_time: 1000,
            summary: oid.into(),
            body: String::new(),
        }
    }

    #[test]
    fn layouts_branch_and_merge() {
        let commits = vec![
            mk("c4", &["c3", "c2"]), // merge commit
            mk("c3", &["c1"]),       // main branch
            mk("c2", &["c1"]),       // feature branch
            mk("c1", &[]),           // root
        ];
        let rows = GraphLayout::layout_batch(commits, &HashMap::new());
        assert_eq!(rows.len(), 4);
        assert!(rows[0].is_merge);
        assert_eq!(rows[0].lane, 0);
        // c2 should occupy a non-zero lane until merging at c1
        assert_eq!(rows[2].lane, 1);
        assert_eq!(rows[3].lane, 0);
    }

    #[test]
    fn layouts_octopus_merge() {
        let commits = vec![
            mk("m", &["a", "b", "c"]),
            mk("a", &["root"]),
            mk("b", &["root"]),
            mk("c", &["root"]),
            mk("root", &[]),
        ];
        let rows = GraphLayout::layout_batch(commits, &HashMap::new());
        assert_eq!(rows.len(), 5);
        assert!(rows[0].max_lanes >= 3);
        assert_eq!(rows[4].lane, 0);
    }
}
