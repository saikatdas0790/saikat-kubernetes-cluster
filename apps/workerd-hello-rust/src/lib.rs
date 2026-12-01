use worker::{
    Context, DurableObject, Env, Method, Request, Response, Result, State, durable_object, event,
    wasm_bindgen,
};

#[durable_object]
pub struct RustHelloCounter {
    state: State,
}

impl DurableObject for RustHelloCounter {
    fn new(state: State, _environment: Env) -> Self {
        Self { state }
    }

    async fn fetch(&self, request: Request) -> Result<Response> {
        let storage = self.state.storage();
        let mut count = storage.get::<u64>("count").await?.unwrap_or(0);
        if request.method() == Method::Post {
            count += 1;
            storage.put("count", count).await?;
        }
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
