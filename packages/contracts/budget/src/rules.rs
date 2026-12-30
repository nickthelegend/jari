//! Hiring budgets pin both contracts at deployment. A provider label alone
//! cannot authenticate a payment. Inspect the actual arguments to each ABI.
use super::*;
use soroban_sdk::{xdr::ToXdr, BytesN, String};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Venues {
    pub market: Address,
    pub court: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Recipient {
    pub owner: Address,
    pub id: String,
    pub plan: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rules {
    pub per_hire: i128,
    pub per_day: i128,
    pub ends: u64,
    pub allowed: Vec<Recipient>,
    pub ask_above: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Hire {
    pub recipient: Recipient,
    pub amount: i128,
    pub kind: Symbol,
    pub args: Vec<Val>,
    pub reason: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub id: u64,
    pub recipient: Recipient,
    pub amount: i128,
    pub kind: Symbol,
    pub reason: String,
    pub expires: u64,
    pub approved: bool,
    pub digest: BytesN<32>,
}

fn arg<T: TryFromVal<Env, Val>>(env: &Env, h: &Hire, i: u32) -> Result<T, Error> {
    T::try_from_val(env, &h.args.get(i).ok_or(Error::BadTarget)?).map_err(|_| Error::BadTarget)
}

fn validate(env: &Env, h: &Hire) -> Result<(Address, Symbol, u64), Error> {
    let r = Budget::my_rules(env.clone()).ok_or(Error::BadTarget)?;
    let venues: Venues = inst(env, &Key::Venues);
    let now = env.ledger().timestamp();
    if inst::<bool>(env, &Key::Revoked) {
        return Err(Error::Revoked);
    }
    if inst::<bool>(env, &Key::Paused) {
        return Err(Error::Paused);
    }
    if now >= r.ends {
        return Err(Error::Ended);
    }
    if h.amount <= 0 {
        return Err(Error::BadAmount);
    }
    if h.amount > r.per_hire {
        return Err(Error::PerHire);
    }
    if h.amount > r.per_day - spent(env, &Key::Day(today(env))) {
        return Err(Error::CapPerDay);
    }
    if h.reason.is_empty()
        || h.reason.len() > 160
        || h.recipient.id.is_empty()
        || h.recipient.id.len() > 64
    {
        return Err(Error::BadRequest);
    }
    let who = &h.recipient;
    if !r.allowed.is_empty() && !r.allowed.contains(who) {
        return Err(Error::NotAllowed);
    }
    if arg::<Address>(env, h, 0)? != this(env) {
        return Err(Error::BadTarget);
    }
    let expiry = r.ends.min(now + 600);
    if h.kind == symbol_short!("channel") {
        // Word-only servers have no plan. With a list we must be able to
        // distinguish two agents of the same owner, so refuse those channels.
        if !r.allowed.is_empty() && who.plan.is_none() {
            return Err(Error::NoPlan);
        }
        if h.args.len() != 8
            || arg::<Address>(env, h, 1)? != who.owner
            || arg::<Address>(env, h, 2)? != inst(env, &Key::Token)
            || arg::<i128>(env, h, 3)? != h.amount
            || arg::<Option<u64>>(env, h, 5)? != who.plan
        {
            return Err(Error::BadTarget);
        }
        Ok((venues.market, Symbol::new(env, "open_channel"), expiry))
    } else if h.kind == symbol_short!("job") {
        if h.args.len() != 9
            || arg::<Address>(env, h, 1)? != inst(env, &Key::Agent)
            || arg::<Address>(env, h, 2)? != who.owner
            || arg::<String>(env, h, 3)? != who.id
        {
            return Err(Error::BadTarget);
        }
        let due = arg::<u64>(env, h, 6)?;
        if due <= now {
            return Err(Error::Ended);
        }
        Ok((venues.court, symbol_short!("hire"), expiry.min(due)))
    } else {
        Err(Error::KindNotAllowed)
    }
}

fn digest(env: &Env, h: &Hire) -> BytesN<32> {
    env.crypto().sha256(&h.clone().to_xdr(env)).to_bytes()
}

fn save(env: &Env, requests: Vec<Request>) {
    env.storage().instance().set(&Key::Requests, &requests);
    bump_instance(env);
}

fn decide(env: Env, id: u64, approve: bool) -> Result<(), Error> {
    inst::<Address>(&env, &Key::Owner).require_auth();
    let mut pending = Budget::waiting_requests(env.clone());
    for (i, mut req) in pending.iter().enumerate() {
        if req.id == id && !req.approved {
            if approve {
                req.approved = true;
                pending.set(i as u32, req);
            } else {
                pending.remove(i as u32);
            }
            save(&env, pending);
            return Ok(());
        }
    }
    Err(Error::BadRequest)
}

#[contractimpl]
impl Budget {
    pub fn my_rules(env: Env) -> Option<Rules> {
        env.storage().instance().get(&Key::Rules)
    }

    pub fn set_rules(env: Env, rules: Rules) -> Result<(), Error> {
        inst::<Address>(&env, &Key::Owner).require_auth();
        let s = env.storage().instance();
        if !s.has(&Key::Venues) {
            return Err(Error::BadTarget);
        }
        if inst::<bool>(&env, &Key::Revoked) {
            return Err(Error::Revoked);
        }
        if rules.per_day < 0
            || rules.per_hire < 0
            || rules.ask_above < 0
            || rules.allowed.len() > 32
            || rules
                .allowed
                .iter()
                .any(|x| x.id.is_empty() || x.id.len() > 64)
        {
            return Err(Error::BadCaps);
        }
        let cap = rules.per_day;
        s.set(
            &Key::Caps,
            &Caps {
                per_day: cap,
                per_provider_day: cap,
                per_kind: soroban_sdk::map![
                    &env,
                    (symbol_short!("job"), cap),
                    (symbol_short!("channel"), cap)
                ],
            },
        );
        s.set(&Key::Rules, &rules);
        s.set(&Key::Paused, &false);
        // An edit or resume never carries a prior approval forward.
        save(&env, Vec::new(&env));
        Ok(())
    }

    pub fn pause(env: Env) -> Result<(), Error> {
        inst::<Address>(&env, &Key::Owner).require_auth();
        if inst::<bool>(&env, &Key::Revoked) {
            return Err(Error::Revoked);
        }
        env.storage().instance().set(&Key::Paused, &true);
        save(&env, Vec::new(&env));
        Ok(())
    }

    pub fn close(env: Env) -> Result<i128, Error> {
        Self::revoke(env)
    }

    pub fn waiting_requests(env: Env) -> Vec<Request> {
        let mut live = Vec::new(&env);
        if !inst::<bool>(&env, &Key::Revoked) {
            for req in inst::<Vec<Request>>(&env, &Key::Requests).iter() {
                if req.expires > env.ledger().timestamp() {
                    live.push_back(req);
                }
            }
        }
        live
    }

    pub fn ask_owner(env: Env, hire: Hire) -> Result<u64, Error> {
        inst::<Address>(&env, &Key::Agent).require_auth();
        let (_, _, expires) = validate(&env, &hire)?;
        let mut live = Self::waiting_requests(env.clone());
        let hash = digest(&env, &hire);
        for r in live.iter() {
            if r.digest == hash {
                return Ok(r.id);
            }
        }
        if live.len() >= 12 {
            return Err(Error::QueueFull);
        }
        let id = inst::<u64>(&env, &Key::Next) + 1;
        env.storage().instance().set(&Key::Next, &id);
        live.push_back(Request {
            id,
            expires,
            digest: hash,
            approved: false,
            recipient: hire.recipient,
            amount: hire.amount,
            reason: hire.reason,
            kind: hire.kind,
        });
        save(&env, live);
        Ok(id)
    }

    pub fn approve_request(env: Env, id: u64) -> Result<(), Error> {
        decide(env, id, true)
    }
    pub fn reject_request(env: Env, id: u64) -> Result<(), Error> {
        decide(env, id, false)
    }

    pub fn hire(env: Env, hire: Hire, request: Option<u64>) -> Result<Val, Error> {
        inst::<Address>(&env, &Key::Agent).require_auth();
        let (target, func, _) = validate(&env, &hire)?;
        if let Some(id) = request {
            let mut live = Self::waiting_requests(env.clone());
            let hash = digest(&env, &hire);
            let i = live
                .iter()
                .position(|r| r.id == id && r.approved && r.digest == hash)
                .ok_or(Error::BadRequest)?;
            live.remove(i as u32);
            save(&env, live);
        } else if hire.amount > inst::<Rules>(&env, &Key::Rules).ask_above {
            return Err(Error::AskFirst);
        }
        pay(
            env,
            hire.kind,
            hire.recipient.owner,
            hire.amount,
            target,
            func,
            hire.args,
        )
    }
}
