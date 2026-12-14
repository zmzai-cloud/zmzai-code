import concurrent.futures, hashlib, json, os, pathlib, subprocess
tag = os.environ["TAG"]
files = json.loads(pathlib.Path("archive.json").read_text())[tag]
def assets():
    remote = json.loads(subprocess.check_output(["gh","api",f"repos/zmzai-cloud/zmzai-code/releases/tags/{tag}"]))
    assert remote["tag_name"] == tag and not remote["draft"]
    return {a["name"]:(a["digest"],a["size"]) for a in remote["assets"]}
existing = assets()
def mirror(name):
    digest, size = files[name]
    if name in existing:
        assert existing[name] == ("sha256:"+digest,size)
        return
    url = f"https://zmzai.oss-cn-beijing.aliyuncs.com/releases/harness/{tag}/{name}"
    subprocess.run(["curl","-fsS","--retry","4","--max-time","1500","-o",name,url],check=True)
    assert pathlib.Path(name).stat().st_size == size
    with open(name,"rb") as file:
        assert hashlib.file_digest(file,"sha256").hexdigest() == digest
    subprocess.run(["gh","release","upload",tag,name,"-R","zmzai-cloud/zmzai-code"],check=True)
with concurrent.futures.ThreadPoolExecutor(4) as pool:
    list(pool.map(mirror,files))
remote = assets()
for name,(digest,size) in files.items():
    assert remote[name] == ("sha256:"+digest,size)
    print("Verified",tag,name,digest)
