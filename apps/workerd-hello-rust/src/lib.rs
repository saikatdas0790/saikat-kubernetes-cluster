use worker::{
    Context, DurableObject, Env, Method, Request, Response, Result, SqlStorageValue, State,
    durable_object, event, wasm_bindgen,
};

#[durable_object]
pub struct RustHelloCounter {
    state: State,
    environment: Env,
}

impl DurableObject for RustHelloCounter {
    fn new(state: State, environment: Env) -> Self {
        Self { state, environment }
    }

    async fn fetch(&self, request: Request) -> Result<Response> {
        let sql = self.state.storage().sql();
        sql.exec("CREATE TABLE IF NOT EXISTS counter (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 9007199254740991)) STRICT", None)?;
        sql.exec(
            "INSERT INTO counter (singleton, count) VALUES (1, ?) ON CONFLICT(singleton) DO NOTHING",
            vec![SqlStorageValue::String(self.environment.var("INITIAL_COUNTER_VALUE")?.to_string())],
        )?;
        let query = if request.method() == Method::Post {
            "UPDATE counter SET count = count + 1 WHERE singleton = 1 RETURNING count"
        } else {
            "SELECT count FROM counter WHERE singleton = 1"
        };
        let cursor = sql.exec(query, None)?;
        let row = cursor.raw().next().transpose()?;
        let Some([SqlStorageValue::Integer(count)]) = row.as_deref() else {
            return Err(worker::Error::RustError(
                "Expected one SQLite counter row".into(),
            ));
        };
        Response::ok(format!("Hello from Rust/Wasm! Count: {count}\n"))
    }
}

#[event(fetch)]
async fn fetch(request: Request, environment: Env, _context: Context) -> Result<Response> {
    if request.path() != "/rust/counter" {
        return Response::error("Not found", 404);
    }
    if !matches!(request.method(), Method::Get | Method::Post) {
        return Response::error("Method not allowed", 405);
    }
    environment
        .durable_object("RUST_HELLO_COUNTER")?
        .get_by_name("hello-world-rust")?
        .fetch_with_request(request)
        .await
}
