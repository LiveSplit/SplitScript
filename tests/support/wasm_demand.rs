// Demand comparisons that allow GC/function indices to be renumbered.

use std::collections::BTreeMap;
use wasmparser::{Operator, Parser, Payload};

#[derive(Debug, Default, PartialEq, Eq)]
struct Demand {
    types: usize,
    functions: u32,
    locals: u32,
    operators: BTreeMap<String, usize>,
    data: Vec<Vec<u8>>,
}

fn demand(wasm: &[u8]) -> Demand {
    let mut demand = Demand::default();
    for payload in Parser::new(0).parse_all(wasm) {
        match payload.unwrap() {
            Payload::TypeSection(types) => {
                demand.types = types
                    .into_iter()
                    .map(|group| group.unwrap().types().len())
                    .sum();
            }
            Payload::FunctionSection(functions) => demand.functions = functions.count(),
            Payload::DataSection(data) => {
                demand.data = data
                    .into_iter()
                    .map(|segment| segment.unwrap().data.to_vec())
                    .collect();
            }
            Payload::CodeSectionEntry(body) => {
                for local in body.get_locals_reader().unwrap() {
                    demand.locals += local.unwrap().0;
                }
                for operator in body.get_operators_reader().unwrap() {
                    let operator = operator.unwrap();
                    let debug = format!("{operator:?}");
                    // Constants are program data, not renumberable type/function references.
                    let key = match operator {
                        Operator::I32Const { .. }
                        | Operator::I64Const { .. }
                        | Operator::F32Const { .. }
                        | Operator::F64Const { .. } => debug,
                        _ => debug.split(' ').next().unwrap().to_owned(),
                    };
                    *demand.operators.entry(key).or_default() += 1;
                }
            }
            _ => {}
        }
    }
    demand
}

/// Reject added types/locals and require identical function counts, opcode and
/// constant histograms, and data. Renumbered references may change encoding widths and
/// let size-driven cleanup remove an additional unused local or type.
pub fn assert_no_extra_demand(left: &[u8], right: &[u8]) {
    let left = demand(left);
    let right = demand(right);
    assert!(
        right.types <= left.types,
        "unused declarations retained extra types: {} -> {}",
        left.types,
        right.types
    );
    assert!(
        right.locals <= left.locals,
        "unused declarations retained extra locals: {} -> {}",
        left.locals,
        right.locals
    );
    assert_eq!(left.functions, right.functions);
    assert_eq!(left.operators, right.operators);
    assert_eq!(left.data, right.data);
}
