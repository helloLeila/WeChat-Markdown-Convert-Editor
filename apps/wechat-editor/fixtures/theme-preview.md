# CubeSandbox 进程管理

我想在沙箱里跑个冒烟测试。启动一个 HTTP 服务，用 curl 发个请求，然后关掉服务。用早期的 CubeSandbox SDK 写完这三行，程序卡在了第一行。

`commands.run()` 要等命令退出才返回。服务在等请求，发请求的代码却在等服务退出。

![CubeSandbox 进程管理架构](/assets/covers/cubesandbox.jpg)

## 启动命令，应该等到哪一步？

我给 Python、Node.js 和 Go 三端 SDK 补后台执行能力时，沙箱里的 `cube-envd` 已经提供了进程接口。要改的是客户端把控制权交还给调用方的时机。

以 Python 为例。假设 `sb` 是一个已经连上的沙箱，下面几行就能拿到后台进程的句柄，再断开、重连。

```python
cmd = "python3 -m http.server 8000"
job = sb.commands.run(cmd, background=True)
pid = job.pid
job.disconnect()
job = sb.commands.connect(pid)
```

这中间只启动了一次 Python。第一次调用走 `Start`，最后一行走 `Connect`。两次调用都要从响应流里读到携带 PID 的 `start` 事件，才能把句柄交给调用方。赶在它前面到达的心跳帧得跳过去。

> 拿到了 PID，8000 端口就一定能连上吗？

进程刚启动时，Python 可能还在导入模块。冒烟测试得给服务留出启动时间，在限定时间内轮询端口，等它开始监听，再发业务请求。测试结束后，用 `sb.commands.kill(pid)` 清理进程。

## 从字节流里读出一条日志

查进程列表，发一条请求就能拿到一份结果。看日志就麻烦些，同一条 HTTP 响应里会陆续收到许多条消息。

| 接口 | 返回方式 |
| --- | --- |
| Start、Connect | 持续返回事件 |
| List、SendInput | 单次 JSON 响应 |
| CloseStdin、SendSignal | 单次 JSON 响应 |

流式接口用 5 个字节标记每一帧的开头。第一个字节是标志位，后面四个字节按大端序存放负载长度。举个例子，读到 `00 00 00 00 1A`，接下来就得收齐 26 个字节，才能解析这一帧的 JSON。

解析成功，日志照样可能乱码。比如子进程打印了一个「中」字，UTF-8 编码是 `E4 B8 AD`。把两个输出事件里的 stdout 分别做 Base64 解码，前一段可能只拿到 `E4 B8`，后一段才拿到 `AD`。

试着在 Python 里把这个字拆开：

```python
import codecs

utf8 = codecs.getincrementaldecoder("utf-8")
decoder = utf8()
a = decoder.decode(bytes.fromhex("E4 B8"))
b = decoder.decode(bytes.fromhex("AD"))
assert (a, b) == ("", "中")
```

第一回调用返回空字符串。那两个字节暂存在解码器里，下一回才拼出完整的字。stdout 和 stderr 得各用一个解码器，流结束时再分别收尾。否则两路日志交替到达，错误输出里的第一个字节就可能接到标准输出的半个汉字后面。

## 断开连接以后，谁还活着？

联调时，我在容器里单独启动了真实的 `cube-envd`。先启动一个常驻进程，记下 PID，断开输出流，再查进程列表。原来的 PID 还在，这时调用 `connect(pid)` 就能继续读它的输出。

这个验证有个前提：**同一个沙箱实例，原进程仍在运行。** 如果中途回滚过快照，即使进程列表里又出现了相同的数字，也得先核对它现在指向谁。

---

本文改编自 helloLeila 的掘金技术手记 [《AI Infra 云沙箱实践（下）：CubeSandbox 三端 SDK 后台进程管理的设计与实现》](https://juejin.cn/post/7720160295808761865)。
